#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
use core::arch::wasm32::*;

pub fn ink_coverage(data: &[u8], pixel_count: usize, threshold: u8) -> f64 {
    let st = ((pixel_count as f64 / 50000.0).sqrt().floor() as usize).max(1);
    let mut nw = 0usize;
    let mut sm = 0usize;
    let len = data.len();
    let mut i = 0;

    #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
    if st == 1 && len >= 16 {
        // Fast SIMD path for dense scans (4 RGBA pixels per 16-byte load).
        // Uses the same Rec.601 weights (0.299, 0.587, 0.114) as the scalar path.
        let thresh_v = f32x4_splat(threshold as f32);
        let w_r = f32x4_splat(0.299);
        let w_g = f32x4_splat(0.587);
        let w_b = f32x4_splat(0.114);

        while i + 16 <= len {
            let chunk = unsafe { v128_load(data.as_ptr().add(i) as *const v128) };
            let r_u32 = u32x4(
                u8x16_extract_lane::<0>(chunk) as u32,
                u8x16_extract_lane::<4>(chunk) as u32,
                u8x16_extract_lane::<8>(chunk) as u32,
                u8x16_extract_lane::<12>(chunk) as u32,
            );
            let g_u32 = u32x4(
                u8x16_extract_lane::<1>(chunk) as u32,
                u8x16_extract_lane::<5>(chunk) as u32,
                u8x16_extract_lane::<9>(chunk) as u32,
                u8x16_extract_lane::<13>(chunk) as u32,
            );
            let b_u32 = u32x4(
                u8x16_extract_lane::<2>(chunk) as u32,
                u8x16_extract_lane::<6>(chunk) as u32,
                u8x16_extract_lane::<10>(chunk) as u32,
                u8x16_extract_lane::<14>(chunk) as u32,
            );

            let lum = f32x4_add(
                f32x4_add(
                    f32x4_mul(f32x4_convert_u32x4(r_u32), w_r),
                    f32x4_mul(f32x4_convert_u32x4(g_u32), w_g),
                ),
                f32x4_mul(f32x4_convert_u32x4(b_u32), w_b),
            );
            let mask = f32x4_lt(lum, thresh_v);
            nw += u32x4_bitmask(mask).count_ones() as usize;
            sm += 4;
            i += 16;
        }
    }

    while i + 2 < len {
        let lum = 0.299 * data[i] as f64 + 0.587 * data[i + 1] as f64 + 0.114 * data[i + 2] as f64;
        if lum < threshold as f64 {
            nw += 1;
        }
        sm += 1;
        i += 4 * st;
    }
    if sm == 0 {
        return 0.0;
    }
    let pct = (nw as f64 / sm as f64) * 100.0;
    (pct * 10.0).round() / 10.0
}
