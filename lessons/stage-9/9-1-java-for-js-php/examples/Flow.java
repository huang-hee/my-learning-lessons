class Flow {
    public static void main(String[] args) {
        // region loops
        String[] roles = {"user", "assistant", "tool"};
        for (int i = 0; i < roles.length; i++) {
            System.out.print(i + "=" + roles[i] + " ");
        }
        System.out.println();
        for (String role : roles) {
            if (role.equals("assistant")) continue;
            System.out.print(role + " ");
        }
        System.out.println();
        // endregion loops

        // region inferred
        var count = 3;
        var names = new String[] {"小明", "小红"};
        count = count + names.length;
        System.out.println(count);
        // endregion inferred

        // region old-switch
        String status = "queued";
        switch (status) {
            case "queued":
                System.out.println("排队中");
            case "running":
                System.out.println("运行中");
                break;
            default:
                System.out.println("已结束");
        }
        // endregion old-switch

        // region new-switch
        String label = switch (status) {
            case "queued" -> "排队中";
            case "running", "waiting_approval" -> "进行中";
            default -> {
                String text = "已结束：" + status;
                yield text;
            }
        };
        System.out.println(label);
        // endregion new-switch
    }
}
