package demo;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class StrongBudgetTest {
    // region strong
    private final Budget budget = Budgets.of(100);

    @Test
    @DisplayName("正好用完可以，再多一个就不行")
    void exactlyTheLimit() {
        assertThat(budget.tryUse(60)).isTrue();
        assertThat(budget.tryUse(40)).isTrue();
        assertThat(budget.tryUse(1)).isFalse();
    }

    @Test
    @DisplayName("不够时什么也不扣")
    void rejectedUseCostsNothing() {
        budget.tryUse(60);
        budget.tryUse(41);
        assertThat(budget.left()).isEqualTo(40);
    }
    // endregion strong
}
