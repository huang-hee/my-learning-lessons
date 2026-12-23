struct Record {
    text: String,
}

impl Record {
    fn after(&self, separator: &str) -> &str {
        match self.text.split_once(separator) {
            Some((_, rest)) => rest,
            None => "",
        }
    }

    fn after_full<'s>(&'s self, separator: &str) -> &'s str {
        self.after(separator)
    }

    fn or_default<'d>(&self, default: &'d str) -> &'d str {
        if self.text.is_empty() {
            default
        } else {
            "已填写"
        }
    }
}

fn library(record: &str) -> &str {
    record.split('/').next().unwrap_or(record)
}

fn library_full<'a>(record: &'a str) -> &'a str {
    library(record)
}

fn main() {
    println!("{} {}", library("travel/v1"), library_full("finance/v1"));

    let record = Record {
        text: String::from("travel/expense-policy@v2"),
    };
    println!("{} {}", record.after("/"), record.after_full("@"));
    println!("{}", record.or_default("未填写"));
}
