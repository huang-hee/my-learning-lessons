enum PolicySource {
    End,
    Entry { fallback: PolicySource },
}

fn main() {
    let _end = PolicySource::End;
}
