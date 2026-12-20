pub const PIXELS: usize = 16;
pub const BYTES: usize = PIXELS * 4;

pub fn supported() -> bool {
    #[cfg(target_arch = "aarch64")]
    {
        std::arch::is_aarch64_feature_detected!("neon")
    }
    #[cfg(not(target_arch = "aarch64"))]
    {
        cfg!(target_arch = "x86_64")
    }
}

#[cfg(target_arch = "x86_64")]
#[target_feature(enable = "sse2")]
pub unsafe fn equal_block(a: &[u8; BYTES], b: &[u8; BYTES]) -> bool {
    use std::arch::x86_64::*;
    // SSE2 is part of x86-64. The fixed-size arrays cover each unaligned load.
    let rgb = _mm_set1_epi32(0x00ff_ffff);
    let mut delta = _mm_setzero_si128();
    for offset in [0, 16, 32, 48] {
        let first = _mm_loadu_si128(a.as_ptr().add(offset).cast());
        let second = _mm_loadu_si128(b.as_ptr().add(offset).cast());
        delta = _mm_or_si128(delta, _mm_xor_si128(first, second));
    }
    _mm_movemask_epi8(_mm_cmpeq_epi8(
        _mm_and_si128(delta, rgb),
        _mm_setzero_si128(),
    )) == 0xffff
}

#[cfg(target_arch = "aarch64")]
/// The caller must have checked NEON support.
#[target_feature(enable = "neon")]
pub unsafe fn equal_block(a: &[u8; BYTES], b: &[u8; BYTES]) -> bool {
    use std::arch::aarch64::*;
    // Each load is contained within its fixed-size array.
    let rgb = vreinterpretq_u8_u32(vdupq_n_u32(0x00ff_ffff));
    let mut delta = vdupq_n_u8(0);
    for offset in [0, 16, 32, 48] {
        let first = vld1q_u8(a.as_ptr().add(offset));
        let second = vld1q_u8(b.as_ptr().add(offset));
        delta = vorrq_u8(delta, veorq_u8(first, second));
    }
    vmaxvq_u8(vandq_u8(delta, rgb)) == 0
}

#[cfg(not(any(target_arch = "x86_64", target_arch = "aarch64")))]
pub unsafe fn equal_block(_: &[u8; BYTES], _: &[u8; BYTES]) -> bool {
    false
}
