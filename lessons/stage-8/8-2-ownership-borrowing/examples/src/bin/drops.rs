struct Ticket {
    id: u32,
}

impl Drop for Ticket {
    fn drop(&mut self) {
        println!("  清理 {} 号", self.id);
    }
}

fn consume(ticket: Ticket) {
    println!("  函数收到 {} 号", ticket.id);
}

fn main() {
    println!("1 离开作用域，后声明的先清理");
    {
        let _first = Ticket { id: 1 };
        let _second = Ticket { id: 2 };
    }

    println!("2 移动进函数，函数结束就清理");
    let moved = Ticket { id: 3 };
    consume(moved);

    println!("3 用 drop 提前清理");
    let early = Ticket { id: 4 };
    drop(early);

    println!("4 重新赋值，旧值立刻清理");
    let mut slot = Ticket { id: 5 };
    println!("  原来是 {} 号", slot.id);
    slot = Ticket { id: 6 };
    println!("  现在是 {} 号", slot.id);
}
