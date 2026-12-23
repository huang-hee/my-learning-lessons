// 判题用的内存分配器，接在练习的 lib.rs 末尾编译。
// 每块内存前面留 32 字节记账。释放时填满 0xDD 且不还给系统，
// 所以读已释放的内存必然读到坏字节，同一块释放两次也必然能认出来。
use std::alloc::{GlobalAlloc, Layout, System};
use std::io::Write;
use std::sync::atomic::{AtomicUsize, Ordering};

const ROOM: usize = 32;
const LIVE_MARK: usize = 0x6d6c_6c5f_6c69_7665;
const DEAD_MARK: usize = 0x6d6c_6c5f_6465_6164;

static LIVE: AtomicUsize = AtomicUsize::new(0);
/// 最近释放过的地址。内存不还给系统，所以这些地址不会再分配出去。
static FREED: [AtomicUsize; 1 << 14] = [const { AtomicUsize::new(0) }; 1 << 14];
static FREES: AtomicUsize = AtomicUsize::new(0);

unsafe extern "C" {
    fn _exit(code: i32) -> !;
}

struct Meter;

#[global_allocator]
static METER: Meter = Meter;

fn stop(message: &str) -> ! {
    let _ = std::io::stderr().write_all(message.as_bytes());
    // 直接退出，不留系统的崩溃报告。
    unsafe { _exit(70) }
}

unsafe impl GlobalAlloc for Meter {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let room = ROOM.max(layout.align());
        let Ok(whole) = Layout::from_size_align(layout.size() + room, layout.align().max(16))
        else {
            return std::ptr::null_mut();
        };
        unsafe {
            let start = System.alloc(whole);
            if start.is_null() {
                return start;
            }
            let data = start.add(room);
            data.sub(16).cast::<usize>().write(LIVE_MARK);
            data.sub(8).cast::<usize>().write(layout.size());
            LIVE.fetch_add(1, Ordering::SeqCst);
            data
        }
    }

    unsafe fn dealloc(&self, data: *mut u8, layout: Layout) {
        unsafe {
            let mark = data.sub(16).cast::<usize>();
            match mark.read_unaligned() {
                LIVE_MARK => {}
                DEAD_MARK => stop("\nmll-memory: 同一块内存被释放了两次\n"),
                _ => stop("\nmll-memory: 释放了一个不是这样分配出来的地址\n"),
            }
            if data.sub(8).cast::<usize>().read() != layout.size() {
                stop("\nmll-memory: 释放时的类型或大小和分配时不同\n");
            }
            mark.write(DEAD_MARK);
            std::ptr::write_bytes(data, 0xDD, layout.size());
            LIVE.fetch_sub(1, Ordering::SeqCst);
            let slot = FREES.fetch_add(1, Ordering::SeqCst) % FREED.len();
            FREED[slot].store(data as usize, Ordering::SeqCst);
        }
    }
}

/// 现在还有多少块内存没有释放。
#[unsafe(no_mangle)]
pub extern "C" fn mll_live_blocks() -> usize {
    LIVE.load(Ordering::SeqCst)
}

/// 这个地址上的内存是不是已经释放了。
#[unsafe(no_mangle)]
pub extern "C" fn mll_is_freed(address: usize) -> bool {
    address != 0
        && FREED
            .iter()
            .any(|freed| freed.load(Ordering::SeqCst) == address)
}
