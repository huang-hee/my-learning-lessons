use field_names::FieldNames;

#[derive(FieldNames)]
enum Decision {
    Approved,
    Rejected { reason: String },
}

fn main() {}
