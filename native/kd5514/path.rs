// SPDX-License-Identifier: MIT
// Stable indexed min-heap. Updating a Map entry preserves its insertion order.
#![no_std]
use core::panic::PanicInfo;
#[panic_handler]
fn panic(_: &PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}
#[derive(Clone, Copy)]
struct Entry {
    score: f64,
    order: u32,
    key: usize,
}
static mut HEAP: [Entry; 4097] = [Entry {
    score: 0.,
    order: 0,
    key: 0,
}; 4097];
static mut INDEX: [u16; 65536] = [0; 65536];
static mut SIZE: usize = 0;
static mut NEXT: u32 = 0;

unsafe fn set(i: usize, e: Entry) {
    HEAP[i] = e;
    INDEX[e.key] = i as u16;
}
fn before(a: Entry, b: Entry) -> bool {
    a.score < b.score || (a.score == b.score && a.order < b.order)
}
#[no_mangle]
pub unsafe extern "C" fn reset() {
    while SIZE > 0 {
        INDEX[HEAP[SIZE].key] = 0;
        SIZE -= 1;
    }
    NEXT = 0;
}
#[no_mangle]
pub unsafe extern "C" fn put(key: usize, score: f64) -> bool {
    if key >= 65536 || !score.is_finite() {
        return false;
    }
    let mut i = INDEX[key] as usize;
    let order = if i == 0 {
        if SIZE >= 4096 || NEXT == u32::MAX {
            return false;
        }
        SIZE += 1;
        i = SIZE;
        NEXT += 1;
        NEXT
    } else {
        if score > HEAP[i].score {
            return false;
        }
        HEAP[i].order
    };
    let e = Entry { key, score, order };
    while i > 1 && before(e, HEAP[i / 2]) {
        set(i, HEAP[i / 2]);
        i /= 2;
    }
    set(i, e);
    true
}
#[no_mangle]
pub unsafe extern "C" fn pop() -> i32 {
    if SIZE == 0 || HEAP[1].score >= 1e9 {
        return -1;
    }
    let first = HEAP[1];
    INDEX[first.key] = 0;
    let last = HEAP[SIZE];
    SIZE -= 1;
    if SIZE > 0 {
        let mut i = 1;
        while i * 2 <= SIZE {
            let mut j = i * 2;
            if j < SIZE && before(HEAP[j + 1], HEAP[j]) {
                j += 1
            }
            if !before(HEAP[j], last) {
                break;
            }
            set(i, HEAP[j]);
            i = j;
        }
        set(i, last);
    }
    first.key as i32
}
