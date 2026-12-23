package demo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class WeakBudgetTest {
    // region weak
    private final Budget budget = Budgets.of(100);

    @Test
    @DisplayName("够用时返回 true")
    void enough() {
        assertThat(budget.tryUse(10)).isTrue();
    }

    @Test
    @DisplayName("不够时返回 false")
    void notEnough() {
        assertThat(budget.tryUse(200)).isFalse();
    }

    @Test
    @DisplayName("0 报错")
    void zero() {
        assertThatThrownBy(() -> budget.tryUse(0))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(budget.left()).isEqualTo(100);
    }
    // endregion weak
}
