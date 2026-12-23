use std::cell::RefCell;
use std::rc::{Rc, Weak};

struct Library {
    name: &'static str,
    policies: RefCell<Vec<Rc<Policy>>>,
}

struct Policy {
    name: &'static str,
    library: Weak<Library>,
}

impl Policy {
    fn owner(&self) -> &'static str {
        match self.library.upgrade() {
            Some(library) => library.name,
            None => "知识库已经释放",
        }
    }
}

impl Drop for Library {
    fn drop(&mut self) {
        println!("释放知识库 {}", self.name);
    }
}

impl Drop for Policy {
    fn drop(&mut self) {
        println!("释放制度 {}", self.name);
    }
}

fn main() {
    let kept;
    {
        let library = Rc::new(Library {
            name: "travel",
            policies: RefCell::default(),
        });
        for name in ["v1", "v2"] {
            let policy = Policy {
                name,
                library: Rc::downgrade(&library),
            };
            library.policies.borrow_mut().push(Rc::new(policy));
        }
        kept = Rc::clone(&library.policies.borrow()[1]);
        println!("{} 属于 {}", kept.name, kept.owner());
        println!(
            "知识库强计数 {}，弱计数 {}",
            Rc::strong_count(&library),
            Rc::weak_count(&library)
        );
    }
    println!("知识库离开了作用域");
    println!("{} 属于 {}", kept.name, kept.owner());
}
