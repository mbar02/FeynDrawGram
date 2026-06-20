/* =============================================================================
 * engine/src/geometry.rs — Edge geometry: base curves, line-type modulation
 * -----------------------------------------------------------------------------
 * The renderer asks this module for the polyline that should be drawn for any
 * edge — straight, arc, bezier — with any line-type modulation (straight,
 * wavy, springy) applied on top.
 *
 * Two-layer model:
 *
 *   1. The BASE curve is the geometric backbone of the edge: a straight line
 *      (Arc with sagitta=0), a circular arc, or a cubic Bezier. It's
 *      described by `Curvature` (in values.rs) and sampled here via
 *      `sample_base(start, end, curvature, t)`, returning the point at
 *      parameter t in [0,1] plus the unit tangent and unit normal,
 *      orientation-consistent (normal = tangent rotated +90°).
 *
 *   2. The LINE TYPE modulates the base curve. `Wavy` shifts the base point
 *      along the local normal by `amplitude * sin(arg)`. `Springy` adds
 *      independent tangent / normal components (amplitudeX / amplitudeY).
 *      The argument `arg` of the trig functions is driven by the LENGTH
 *      travelled along the BASE curve, not by t — that's what keeps the
 *      visual wavelength uniform along a non-uniform base parametrization
 *      (Bezier).
 *
 * Sampling strategy: we lay N samples UNIFORM-BY-ARC-LENGTH along the base
 * curve. For arcs this is trivial (t = s / L). For Bezier we build a small
 * Look-Up Table mapping s → t at construction time (`BezierArclengthLUT`)
 * and interpolate it. N is fixed at SAMPLES_PER_EDGE today; can be raised
 * or made adaptive later.
 *
 * Wavelength rounding: the user-given wavelength is "snapped" so that the
 * total phase advance L / lambda * 2π equals exactly `phi_end - phi_start`
 * plus 2π·k for some integer k. This guarantees both endpoints sit at the
 * requested phases and the line type closes cleanly. When the requested
 * wavelength is so short that no positive k yields a sensible result, the
 * caller is told to fall back to the base curve with no modulation —
 * matching the owner's spec: "Se lunghezza troppo corta fai una retta".
 *
 * Exposed to TS via `Scene::sampleEdgePath` (decorated curve, points + unit
 * tangents) and `Scene::sampleEdgeBaseline` (the corrected baseline the
 * decoration wraps around, for markers/snap). Both apply ENDPOINT CORRECTION so
 * the curve starts/ends exactly on the edge endpoints. The renderer stitches
 * the path samples with tangent-aware quadratic Beziers (smooth without
 * oversampling). For straight edges the renderer keeps its `A/C/L` fast path
 * without going through the sampler.
 * ========================================================================== */

use serde::{Deserialize, Serialize};
use tsify::Tsify;

use crate::values::{Curvature, LineType, Point};

/// Minimum number of polyline vertices per edge. For modulated edges the
/// actual count is `max(SAMPLES_MIN, ceil(SAMPLES_PER_WAVELENGTH * L / lambda))`
/// so we always have at least ~10 sample per wave period, regardless of
/// how short or long the edge happens to be.
const SAMPLES_MIN: usize = 10;
/// Sample density per oscillation period. 10 vertices per wavelength is
/// dense enough that the polyline looks continuous to the eye while
/// keeping the count modest for long edges.
const SAMPLES_PER_WAVELENGTH: f64 = 10.0;

/// Size of the LUT used to invert s → t on cubic Beziers. 32 entries is
/// enough for visually-smooth uniform sampling; we linearly interpolate
/// between table buckets, so even tight curves stay close to truly
/// uniform.
const BEZIER_LUT_ENTRIES: usize = 32;

/// One point on a base curve, with the local orthonormal frame.
#[derive(Clone, Copy, Debug)]
pub struct Sample {
    pub point: Point,
    /// Unit tangent in the direction of increasing t.
    pub tangent: Point,
    /// Unit normal, tangent rotated +90° (right-hand: x → +y).
    pub normal: Point,
}

/* -------------------------------------------------------------------------- */
/* Polyline output                                                             */
/* -------------------------------------------------------------------------- */

/// A polyline (e.g. the corrected baseline from `sample_edge_baseline`).
/// Wrapped as a tsify newtype so the WASM boundary hands the whole array over
/// as one tsify-converted value (matches what `SceneObjects` does for objects).
#[derive(Clone, Debug, Default, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi)]
#[serde(transparent)]
pub struct EdgePolyline(pub Vec<Point>);

/// One sample of an edge's DECORATED curve: the point plus the UNIT TANGENT of
/// the decorated curve there. The renderer stitches consecutive samples with
/// quadratic Beziers whose control point is the intersection of the two tangent
/// lines, giving a smooth line without oversampling.
#[derive(Clone, Copy, Debug, Serialize, Deserialize, Tsify)]
pub struct EdgeSample {
    pub point: Point,
    pub tangent: Point,
}

/// The decorated-curve samples produced by `sample_edge_path`. Same tsify
/// newtype trick as `EdgePolyline`.
#[derive(Clone, Debug, Default, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi)]
#[serde(transparent)]
pub struct EdgePath(pub Vec<EdgeSample>);

/* -------------------------------------------------------------------------- */
/* Public entry — used by Scene to feed the renderer                          */
/* -------------------------------------------------------------------------- */

/// Shared sampling setup for an edge's decorated geometry, plus the two outputs
/// the renderer needs (`sample_edge_path` for the decorated curve with tangents,
/// `sample_edge_baseline` for the corrected baseline).
///
/// ENDPOINT CORRECTION: a wavy/springy curve's raw displacement is non-zero at
/// the endpoints, so without correction the decorated curve wouldn't start/end
/// exactly on the edge's endpoints. We subtract a LINEAR RAMP of the endpoint
/// displacements (`lerp(disp0, disp1)`) from both the decorated curve AND the
/// baseline: that pins both endpoints back onto `start` / `end` while leaving
/// the middle essentially untouched.
struct EdgeSampler {
    base: BaseCurve,
    total_len: f64,
    modulation: Option<Modulation>,
    n: usize,
    /// Decorative displacement vectors at s = 0 and s = total_len.
    disp0: Point,
    disp1: Point,
}

impl EdgeSampler {
    fn new(
        start: Point,
        end: Point,
        curvature: Curvature,
        angle: f64,
        line_type: LineType,
    ) -> Option<Self> {
        let base = BaseCurve::new(start, end, curvature, angle);
        let total_len = base.length();
        if total_len <= EPS {
            return None;
        }
        let modulation = build_modulation(line_type, total_len);
        let n = sample_count(modulation, total_len);
        let (disp0, disp1) = match modulation {
            None => (Point { x: 0.0, y: 0.0 }, Point { x: 0.0, y: 0.0 }),
            Some(m) => (
                displacement(m, &base.sample_at_length(0.0), 0.0),
                displacement(m, &base.sample_at_length(total_len), total_len),
            ),
        };
        Some(EdgeSampler { base, total_len, modulation, n, disp0, disp1 })
    }

    fn s_at(&self, i: usize) -> f64 {
        self.total_len * (i as f64) / ((self.n - 1) as f64)
    }

    /// Linear endpoint-correction term at arc-length `s`.
    fn correction(&self, s: f64) -> Point {
        let u = s / self.total_len;
        Point {
            x: self.disp0.x * (1.0 - u) + self.disp1.x * u,
            y: self.disp0.y * (1.0 - u) + self.disp1.y * u,
        }
    }

    /// Decorated curve point at `s` (clamped to [0, len]), endpoint-corrected
    /// and shifted by `offset` along the base normal (for double-line strands).
    fn decorated(&self, s: f64, offset: f64) -> Point {
        let s = s.clamp(0.0, self.total_len);
        let sample = self.base.sample_at_length(s);
        let disp = match self.modulation {
            None => Point { x: 0.0, y: 0.0 },
            Some(m) => displacement(m, &sample, s),
        };
        let corr = self.correction(s);
        Point {
            x: sample.point.x + disp.x - corr.x + offset * sample.normal.x,
            y: sample.point.y + disp.y - corr.y + offset * sample.normal.y,
        }
    }

    /// Corrected baseline point (the curve the decoration wraps around) at `s`,
    /// shifted by `offset` along the base normal.
    fn baseline(&self, s: f64, offset: f64) -> Point {
        let s = s.clamp(0.0, self.total_len);
        let sample = self.base.sample_at_length(s);
        let corr = self.correction(s);
        Point {
            x: sample.point.x - corr.x + offset * sample.normal.x,
            y: sample.point.y - corr.y + offset * sample.normal.y,
        }
    }
}

/// Samples the DECORATED curve as points + unit tangents. The tangent is the
/// derivative of the analytic decorated position, taken by a tiny central
/// difference (one-sided at the ends) — exact to floating point for any base
/// curve, with no hand-rolled Frenet terms. The renderer stitches the points
/// with tangent-aware quadratic Beziers for a smooth line without oversampling.
///
/// `offset` shifts the strand laterally along the base normal (double lines:
/// sample at `+spacing/2` and `-spacing/2`; `0.0` for the centered curve).
pub fn sample_edge_path(
    start: Point,
    end: Point,
    curvature: Curvature,
    angle: f64,
    line_type: LineType,
    offset: f64,
) -> EdgePath {
    let Some(sampler) = EdgeSampler::new(start, end, curvature, angle, line_type) else {
        return EdgePath(vec![
            EdgeSample { point: start, tangent: Point { x: 1.0, y: 0.0 } },
            EdgeSample { point: end, tangent: Point { x: 1.0, y: 0.0 } },
        ]);
    };
    // Tangent step: a small fraction of the curve length.
    let h = (sampler.total_len * 1e-4).max(EPS);
    let mut out = Vec::with_capacity(sampler.n);
    for i in 0..sampler.n {
        let s = sampler.s_at(i);
        let point = sampler.decorated(s, offset);
        let sa = (s - h).max(0.0);
        let sb = (s + h).min(sampler.total_len);
        let pa = sampler.decorated(sa, offset);
        let pb = sampler.decorated(sb, offset);
        let tx = pb.x - pa.x;
        let ty = pb.y - pa.y;
        let tlen = tx.hypot(ty);
        let tangent = if tlen > EPS {
            Point { x: tx / tlen, y: ty / tlen }
        } else {
            Point { x: 1.0, y: 0.0 }
        };
        out.push(EdgeSample { point, tangent });
    }
    EdgePath(out)
}

/// Samples the corrected BASELINE (no decorative displacement) as a polyline,
/// shifted by `offset` along the base normal. Used for on-curve marker placement
/// and snap targets, and for the straight strands of a double line.
pub fn sample_edge_baseline(
    start: Point,
    end: Point,
    curvature: Curvature,
    angle: f64,
    line_type: LineType,
    offset: f64,
) -> EdgePolyline {
    let Some(sampler) = EdgeSampler::new(start, end, curvature, angle, line_type) else {
        return EdgePolyline(vec![start, end]);
    };
    let mut out = Vec::with_capacity(sampler.n);
    for i in 0..sampler.n {
        out.push(sampler.baseline(sampler.s_at(i), offset));
    }
    EdgePolyline(out)
}

/// Decides whether/how a line type modulates the base curve (wavelength snapped
/// so the endpoint phases close; `None` falls back to the bare base curve).
fn build_modulation(line_type: LineType, total_len: f64) -> Option<Modulation> {
    match line_type {
        LineType::Straight => None,
        LineType::Wavy { amplitude, phase_start, phase_end, wavelength } => {
            snap_wavelength(wavelength, total_len, phase_start, phase_end).map(|snapped| {
                Modulation::Wavy {
                    amplitude,
                    phase_start_rad: phase_start.to_radians(),
                    wavelength: snapped,
                }
            })
        }
        LineType::Springy {
            amplitude_x,
            amplitude_y,
            phase_start,
            phase_end,
            wavelength,
        } => snap_wavelength(wavelength, total_len, phase_start, phase_end).map(|snapped| {
            Modulation::Springy {
                amplitude_x,
                amplitude_y,
                phase_start_rad: phase_start.to_radians(),
                wavelength: snapped,
            }
        }),
    }
}

/// Sample count: scales with how many wavelengths fit on the curve so long
/// edges aren't under-sampled and short ones don't waste vertices. Unmodulated
/// edges keep the minimum count.
fn sample_count(modulation: Option<Modulation>, total_len: f64) -> usize {
    let wavelength = match modulation {
        None => None,
        Some(Modulation::Wavy { wavelength, .. }) => Some(wavelength),
        Some(Modulation::Springy { wavelength, .. }) => Some(wavelength),
    };
    match wavelength {
        None => SAMPLES_MIN.max(2),
        Some(lambda) if lambda > 0.0 => {
            let computed = (SAMPLES_PER_WAVELENGTH * total_len / lambda).ceil() as i64;
            (computed.max(SAMPLES_MIN as i64) as usize).max(2)
        }
        Some(_) => SAMPLES_MIN.max(2),
    }
}

/// The decorative displacement VECTOR at arc-length `s` for the given frame.
/// Wavy offsets along the normal; springy along both tangent and normal.
fn displacement(m: Modulation, sample: &Sample, s: f64) -> Point {
    match m {
        Modulation::Wavy { amplitude, phase_start_rad, wavelength } => {
            let arg = phase_start_rad + 2.0 * std::f64::consts::PI * s / wavelength;
            let d = amplitude * arg.sin();
            Point { x: d * sample.normal.x, y: d * sample.normal.y }
        }
        Modulation::Springy { amplitude_x, amplitude_y, phase_start_rad, wavelength } => {
            let arg = phase_start_rad + 2.0 * std::f64::consts::PI * s / wavelength;
            let cs = arg.cos();
            let sn = arg.sin();
            Point {
                x: amplitude_x * cs * sample.tangent.x + amplitude_y * sn * sample.normal.x,
                y: amplitude_x * cs * sample.tangent.y + amplitude_y * sn * sample.normal.y,
            }
        }
    }
}

/// Internal description of how the line-type modulates the base curve, with
/// the wavelength already snapped (so the inner loop is simple math). When
/// `None`, the polyline equals the base curve.
#[derive(Clone, Copy, Debug)]
enum Modulation {
    Wavy {
        amplitude: f64,
        phase_start_rad: f64,
        wavelength: f64,
    },
    Springy {
        amplitude_x: f64,
        amplitude_y: f64,
        phase_start_rad: f64,
        wavelength: f64,
    },
}

/* -------------------------------------------------------------------------- */
/* Wavelength rounding                                                        */
/* -------------------------------------------------------------------------- */

/// Snaps the user's wavelength to the nearest value that closes the phase
/// requirement. With L the base length, lambda_user the requested
/// wavelength, and phi_s / phi_e the requested phases (in degrees):
///
///   total advance in 2π's:  L / lambda  =  (phi_e - phi_s) / 360 + k
///
/// Solving for the integer k closest to the user's choice:
///
///   k = round(L / lambda_user - (phi_e - phi_s) / 360)
///   lambda = L / (k + (phi_e - phi_s) / 360)
///
/// Returns None when the math wouldn't yield a sensible positive wavelength
/// (k ≤ 0 or denominator ≤ 0): caller falls back to the base curve.
fn snap_wavelength(
    lambda_user: f64,
    total_len: f64,
    phi_start_deg: f64,
    phi_end_deg: f64,
) -> Option<f64> {
    if !lambda_user.is_finite() || lambda_user <= 0.0 {
        return None;
    }
    let phase_turn = (phi_end_deg - phi_start_deg) / 360.0;
    let k = (total_len / lambda_user - phase_turn).round();
    let denom = k + phase_turn;
    if denom <= 0.0 || !denom.is_finite() {
        return None;
    }
    let lambda = total_len / denom;
    if !lambda.is_finite() || lambda <= 0.0 {
        return None;
    }
    Some(lambda)
}

/* -------------------------------------------------------------------------- */
/* Base curves                                                                */
/* -------------------------------------------------------------------------- */

/// Pre-computed geometry for an edge's base curve, ready for arclength-
/// uniform sampling. One enum per curvature kind so each branch keeps the
/// exact data it needs without paying for the others.
enum BaseCurve {
    /// Degenerate (start == end): every sample collapses to `start`.
    Degenerate { start: Point },
    /// Straight segment (or arc with zero sagitta). Sampling is trivial.
    Segment { start: Point, end: Point, length: f64 },
    /// Circular arc described by its center, radius, start angle and signed
    /// angular span (positive = CCW). Sampling along arc-length is uniform
    /// in the angle.
    Arc {
        center: Point,
        radius: f64,
        angle_start: f64,
        angle_span: f64,
        length: f64,
    },
    /// Cubic Bezier with the four control points + an arclength LUT.
    Bezier {
        p0: Point,
        p1: Point,
        p2: Point,
        p3: Point,
        length: f64,
        /// LUT[i] = arc-length from t=0 to t=i/(N-1), monotonically
        /// non-decreasing.
        lut: [f64; BEZIER_LUT_ENTRIES],
    },
}

impl BaseCurve {
    /// A full circle (loop) through the attachment point `start`, radius
    /// `|sagitta|`, oriented by `angle_deg` (the edge's loop rotation). The
    /// center is `start + |sagitta| * (sin angle, -cos angle)` — perpendicular
    /// to the last chord direction, so it matches the renderer's full-circle
    /// path (`curvatureSubpathD`) exactly. Sampling spans a full turn (clockwise
    /// in screen coordinates, matching the renderer's sweep), so markers and
    /// wavy/springy decorations wrap around the loop.
    fn full_circle(start: Point, sagitta: f64, angle_deg: f64) -> Self {
        let r = sagitta.abs();
        let a = angle_deg.to_radians();
        let center = Point {
            x: start.x + r * a.sin(),
            y: start.y - r * a.cos(),
        };
        let angle_start = (start.y - center.y).atan2(start.x - center.x);
        let angle_span = 2.0 * std::f64::consts::PI;
        BaseCurve::Arc {
            center,
            radius: r,
            angle_start,
            angle_span,
            length: r * angle_span,
        }
    }

    fn new(start: Point, end: Point, curvature: Curvature, angle: f64) -> Self {
        let chord = (end.x - start.x).hypot(end.y - start.y);
        if chord <= EPS {
            // Coincident endpoints: a full circle (loop) when there is a sagitta,
            // oriented by the edge `angle`; otherwise a true degenerate point.
            if let Curvature::Arc { sagitta } = curvature {
                if sagitta.abs() > EPS {
                    return BaseCurve::full_circle(start, sagitta, angle);
                }
            }
            return BaseCurve::Degenerate { start };
        }
        match curvature {
            Curvature::Arc { sagitta } if sagitta == 0.0 => BaseCurve::Segment {
                start,
                end,
                length: chord,
            },
            Curvature::Arc { sagitta } => {
                // Mirror of svg-renderer.ts curvatureSubpathD's arc math:
                //   r = (s² + (L/2)²) / (2|s|)
                //   chord midpoint M, perpendicular n = (-dy, dx) / |d|
                //   center sits on the OPPOSITE side of the chord from the bulge,
                //   at distance d = r - |s| from M.
                let half = chord / 2.0;
                let r = (sagitta * sagitta + half * half) / (2.0 * sagitta.abs());
                let mx = (start.x + end.x) / 2.0;
                let my = (start.y + end.y) / 2.0;
                let dx = end.x - start.x;
                let dy = end.y - start.y;
                let px = -dy / chord;
                let py = dx / chord;
                let sgn = if sagitta > 0.0 { 1.0 } else { -1.0 };
                let d = r - sagitta.abs();
                let cx = mx - sgn * px * d;
                let cy = my - sgn * py * d;
                // Angular span from start to end. The center (placed above via
                // `sgn`) already fixes WHICH SIDE the arc bulges; the span is
                // then fully determined by the endpoints: the short way
                // (normalized a1 - a0) for a minor arc, or the complementary
                // long way when |sagitta| > chord/2. We must NOT force the span
                // sign to match the sagitta — `angle_start + span` has to land
                // exactly on `end`, and the natural span already does that.
                // (Forcing the sign sent the sampler around the WRONG side of
                // the circle, so wavy/springy arcs and on-curve markers ended up
                // on the missing part of the circle. Fixed 2026-06-10.)
                let a0 = (start.y - cy).atan2(start.x - cx);
                let a1 = (end.y - cy).atan2(end.x - cx);
                let mut span = a1 - a0;
                while span > std::f64::consts::PI {
                    span -= 2.0 * std::f64::consts::PI;
                }
                while span <= -std::f64::consts::PI {
                    span += 2.0 * std::f64::consts::PI;
                }
                // SEMICIRCLE (|sagitta| == chord/2): start and end are antipodal,
                // so `a1 - a0` is exactly ±π and the normalization above always
                // resolves the tie to +π — which sweeps the WRONG half for a
                // POSITIVE sagitta (the center sits ON the chord here, so it
                // carries no side info; only the sagitta sign does). The minor-arc
                // sweep sign is the continuous limit -sign(sagitta) from both
                // sides, so pin it; otherwise on-curve markers land on the
                // opposite semicircle from the rendered arc.
                if span == std::f64::consts::PI && sagitta > 0.0 {
                    span = -std::f64::consts::PI;
                }
                if sagitta.abs() > half {
                    span = if span > 0.0 {
                        span - 2.0 * std::f64::consts::PI
                    } else {
                        span + 2.0 * std::f64::consts::PI
                    };
                }
                let length = r * span.abs();
                BaseCurve::Arc {
                    center: Point { x: cx, y: cy },
                    radius: r,
                    angle_start: a0,
                    angle_span: span,
                    length,
                }
            }
            Curvature::Bezier {
                start_tangent,
                end_tangent,
            } => {
                // Same control points the renderer uses: endpoint shifted along
                // the tangent vector (angle in degrees, length).
                let a_start = start_tangent.angle.to_radians();
                let a_end = end_tangent.angle.to_radians();
                let p0 = start;
                let p1 = Point {
                    x: start.x + start_tangent.length * a_start.cos(),
                    y: start.y + start_tangent.length * a_start.sin(),
                };
                let p2 = Point {
                    x: end.x + end_tangent.length * a_end.cos(),
                    y: end.y + end_tangent.length * a_end.sin(),
                };
                let p3 = end;
                let (length, lut) = bezier_build_lut(p0, p1, p2, p3);
                BaseCurve::Bezier {
                    p0,
                    p1,
                    p2,
                    p3,
                    length,
                    lut,
                }
            }
        }
    }

    fn length(&self) -> f64 {
        match self {
            BaseCurve::Degenerate { .. } => 0.0,
            BaseCurve::Segment { length, .. } => *length,
            BaseCurve::Arc { length, .. } => *length,
            BaseCurve::Bezier { length, .. } => *length,
        }
    }

    /// Sample at arc-length `s` from the start. Returns point + orthonormal
    /// frame. Out-of-range `s` is clamped to [0, length].
    fn sample_at_length(&self, s: f64) -> Sample {
        match self {
            BaseCurve::Degenerate { start } => Sample {
                point: *start,
                tangent: Point { x: 1.0, y: 0.0 },
                normal: Point { x: 0.0, y: 1.0 },
            },
            BaseCurve::Segment { start, end, length } => {
                let s = s.clamp(0.0, *length);
                let t = if *length > 0.0 { s / *length } else { 0.0 };
                let tx = (end.x - start.x) / *length;
                let ty = (end.y - start.y) / *length;
                Sample {
                    point: Point {
                        x: start.x + (end.x - start.x) * t,
                        y: start.y + (end.y - start.y) * t,
                    },
                    tangent: Point { x: tx, y: ty },
                    normal: Point { x: -ty, y: tx },
                }
            }
            BaseCurve::Arc {
                center,
                radius,
                angle_start,
                angle_span,
                length,
            } => {
                let s = s.clamp(0.0, *length);
                let t = if *length > 0.0 { s / *length } else { 0.0 };
                let a = angle_start + angle_span * t;
                let cx = center.x + radius * a.cos();
                let cy = center.y + radius * a.sin();
                // Tangent direction depends on the SIGN of angle_span: for
                // span > 0 (CCW) the tangent is the radial vector rotated
                // +90°; for span < 0, rotated -90°.
                let sgn = angle_span.signum();
                let tx = -a.sin() * sgn;
                let ty = a.cos() * sgn;
                Sample {
                    point: Point { x: cx, y: cy },
                    tangent: Point { x: tx, y: ty },
                    normal: Point { x: -ty, y: tx },
                }
            }
            BaseCurve::Bezier {
                p0,
                p1,
                p2,
                p3,
                length,
                lut,
            } => {
                let s = s.clamp(0.0, *length);
                let t = bezier_t_at_length(s, *length, lut);
                let pt = bezier_point(*p0, *p1, *p2, *p3, t);
                let dv = bezier_derivative(*p0, *p1, *p2, *p3, t);
                let dlen = dv.x.hypot(dv.y);
                let (tx, ty) = if dlen > EPS {
                    (dv.x / dlen, dv.y / dlen)
                } else {
                    (1.0, 0.0)
                };
                Sample {
                    point: pt,
                    tangent: Point { x: tx, y: ty },
                    normal: Point { x: -ty, y: tx },
                }
            }
        }
    }
}

/* -------------------------------------------------------------------------- */
/* Bezier helpers                                                              */
/* -------------------------------------------------------------------------- */

/// Cubic Bezier point at parameter t.
fn bezier_point(p0: Point, p1: Point, p2: Point, p3: Point, t: f64) -> Point {
    let u = 1.0 - t;
    let b0 = u * u * u;
    let b1 = 3.0 * u * u * t;
    let b2 = 3.0 * u * t * t;
    let b3 = t * t * t;
    Point {
        x: b0 * p0.x + b1 * p1.x + b2 * p2.x + b3 * p3.x,
        y: b0 * p0.y + b1 * p1.y + b2 * p2.y + b3 * p3.y,
    }
}

/// Derivative of a cubic Bezier at parameter t — a quadratic Bezier on the
/// "velocity" control points 3·(p1-p0), 3·(p2-p1), 3·(p3-p2).
fn bezier_derivative(p0: Point, p1: Point, p2: Point, p3: Point, t: f64) -> Point {
    let u = 1.0 - t;
    let q0x = 3.0 * (p1.x - p0.x);
    let q0y = 3.0 * (p1.y - p0.y);
    let q1x = 3.0 * (p2.x - p1.x);
    let q1y = 3.0 * (p2.y - p1.y);
    let q2x = 3.0 * (p3.x - p2.x);
    let q2y = 3.0 * (p3.y - p2.y);
    Point {
        x: u * u * q0x + 2.0 * u * t * q1x + t * t * q2x,
        y: u * u * q0y + 2.0 * u * t * q1y + t * t * q2y,
    }
}

/// Gauss-Legendre 5-point quadrature nodes / weights on [0, 1].
const GL5_NODES: [f64; 5] = [
    0.046_910_077_030_668_004,
    0.230_765_344_947_158_45,
    0.5,
    0.769_234_655_052_841_6,
    0.953_089_922_969_332,
];
const GL5_WEIGHTS: [f64; 5] = [
    0.118_463_442_528_094_54,
    0.239_314_335_249_683_24,
    0.284_444_444_444_444_44,
    0.239_314_335_249_683_24,
    0.118_463_442_528_094_54,
];

/// Arc length of a cubic Bezier from t=a to t=b via Gauss-Legendre 5-point.
fn bezier_arclength(p0: Point, p1: Point, p2: Point, p3: Point, a: f64, b: f64) -> f64 {
    let h = b - a;
    if h <= 0.0 {
        return 0.0;
    }
    let mut sum = 0.0;
    for i in 0..5 {
        let t = a + h * GL5_NODES[i];
        let dv = bezier_derivative(p0, p1, p2, p3, t);
        sum += GL5_WEIGHTS[i] * dv.x.hypot(dv.y);
    }
    sum * h
}

/// Builds the cumulative-arclength LUT and returns (total length, LUT).
fn bezier_build_lut(
    p0: Point,
    p1: Point,
    p2: Point,
    p3: Point,
) -> (f64, [f64; BEZIER_LUT_ENTRIES]) {
    let mut lut = [0.0; BEZIER_LUT_ENTRIES];
    let n = BEZIER_LUT_ENTRIES;
    // Cumulative integration: each LUT cell is the arc-length from t=0 to
    // t = i/(N-1), computed by summing the GL5 integral over each bucket.
    for i in 1..n {
        let t_prev = (i - 1) as f64 / (n - 1) as f64;
        let t_curr = i as f64 / (n - 1) as f64;
        lut[i] = lut[i - 1] + bezier_arclength(p0, p1, p2, p3, t_prev, t_curr);
    }
    let total = lut[n - 1];
    (total, lut)
}

/// Inverts the LUT: returns the t at which arc-length equals `s`. Uses
/// linear interpolation inside the matching bucket; that's accurate
/// enough for visual sampling (the LUT itself is already smooth in
/// uniform buckets). Out-of-range s is clamped to [0, length].
fn bezier_t_at_length(s: f64, length: f64, lut: &[f64; BEZIER_LUT_ENTRIES]) -> f64 {
    if length <= 0.0 {
        return 0.0;
    }
    let s = s.clamp(0.0, length);
    let n = BEZIER_LUT_ENTRIES;
    // Binary search for the bucket.
    let mut lo = 0;
    let mut hi = n - 1;
    while hi - lo > 1 {
        let mid = (lo + hi) / 2;
        if lut[mid] < s {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    let s_lo = lut[lo];
    let s_hi = lut[hi];
    let t_lo = lo as f64 / (n - 1) as f64;
    let t_hi = hi as f64 / (n - 1) as f64;
    let denom = s_hi - s_lo;
    if denom <= 0.0 {
        return t_lo;
    }
    let frac = (s - s_lo) / denom;
    t_lo + (t_hi - t_lo) * frac
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

const EPS: f64 = 1e-9;
