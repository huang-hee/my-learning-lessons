class Session {
    private final String id;

    Session(String id) {
        this.id = id;
    }

    void reset() {
        id = "";
    }
}

class Access {
    public static void main(String[] args) {
        Session session = new Session();
        System.out.println(session.id);
        session.owner = "小明";
    }
}
