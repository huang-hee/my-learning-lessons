class Dispatch {
    // region types
    static class Event {
        String describe() {
            return "事件";
        }
    }

    static class Failed extends Event {
        @Override
        String describe() {
            return "失败，" + super.describe() + "的一种";
        }
    }

    static class Logger {
        String log(Event event) {
            return "log(Event) 收到：" + event.describe();
        }

        String log(Failed failed) {
            return "log(Failed) 收到：" + failed.describe();
        }
    }
    // endregion types

    // region number
    static String size(long value) {
        return "long";
    }

    static String size(Integer value) {
        return "Integer";
    }

    static String size(Object value) {
        return "Object";
    }
    // endregion number

    public static void main(String[] args) {
        // region use
        Logger logger = new Logger();
        Failed failed = new Failed();
        Event event = failed;
        System.out.println(logger.log(failed));
        System.out.println(logger.log(event));
        System.out.println(logger.log((Event) failed));
        // endregion use

        // region use-number
        System.out.println(size(1) + " " + size("1") + " " + size((Integer) 1));
        // endregion use-number
    }
}
