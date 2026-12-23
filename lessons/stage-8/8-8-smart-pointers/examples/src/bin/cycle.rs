use std::cell::RefCell;
use std::rc::Rc;

struct Library {
    name: &'static str,
    policies: RefCell<Vec<Rc<Policy>>>,
}

struct Policy {
    name: &'static str,
    library: Rc<Library>,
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
    {
        let library = Rc::new(Library {
            name: "travel",
            policies: RefCell::default(),
        });
        let policy = Rc::new(Policy {
            name: "v2",
            library: Rc::clone(&library),
        });
        library.policies.borrow_mut().push(Rc::clone(&policy));

        println!("{} 属于 {}", policy.name, policy.library.name);
        println!("知识库强计数 {}", Rc::strong_count(&library));
        println!("制度强计数 {}", Rc::strong_count(&policy));
    }
    println!("两个变量都离开了作用域");
}
