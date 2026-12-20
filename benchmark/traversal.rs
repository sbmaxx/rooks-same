use super::{run, run_inner, Image, Options};
use std::hint::black_box;
use std::path::PathBuf;
use std::time::Instant;

#[test]
#[ignore = "run via node benchmark/simd.js"]
fn benchmark_traversal() {
    let dir = PathBuf::from(std::env::var_os("ROOKS_SIMD_FIXTURES").unwrap());
    let read = |name| Image::decode(&std::fs::read(dir.join(name)).unwrap(), None).unwrap();
    let reference = read("0.png");
    let samples = 16;
    let warmups = 4;
    println!("Predecoded traversal ({warmups} warmups, {samples} samples)");
    for (name, file) in [("small change", "1.png"), ("all pixels differ", "2.png")] {
        let current = read(file);
        for create_diff_image in [false, true] {
            let opts = Options {
                reference_box: None,
                current_box: None,
                reference_rgba: None,
                current_rgba: None,
                tolerance: 0.0,
                antialiasing_tolerance: None,
                caret_width: None,
                cluster_radius: None,
                stop_on_first_fail: false,
                create_diff_image,
                draw_reference: false,
                highlight: 0xff00ff,
            };
            let baseline = run_inner::<false>(&reference, &current, &opts).unwrap();
            let changed = run(&reference, &current, &opts).unwrap();
            assert_eq!(baseline.different_pixels, changed.different_pixels);
            assert_eq!(baseline.pixels.as_deref(), changed.pixels.as_deref());
            let mut timings = [Vec::new(), Vec::new()];
            for sample in 0..(samples + warmups) {
                let order = if sample % 2 == 0 { [0, 1] } else { [1, 0] };
                for index in order {
                    let start = Instant::now();
                    let result = if index == 0 {
                        run_inner::<false>(
                            black_box(&reference),
                            black_box(&current),
                            black_box(&opts),
                        )
                    } else {
                        run(black_box(&reference), black_box(&current), black_box(&opts))
                    };
                    black_box(result.unwrap());
                    if sample >= warmups {
                        timings[index].push(start.elapsed().as_secs_f64() * 1000.0);
                    }
                }
            }
            let [before, after] = timings.map(|mut times| {
                times.sort_by(f64::total_cmp);
                (times[samples / 2 - 1] + times[samples / 2]) / 2.0
            });
            println!("{name}, diff={create_diff_image}: scalar {before:.3} ms, SIMD {after:.3} ms");
        }
    }
}
