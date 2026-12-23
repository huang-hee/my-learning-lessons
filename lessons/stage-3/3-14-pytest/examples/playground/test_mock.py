from unittest.mock import AsyncMock, Mock, create_autospec

import pytest

from examples.playground.titles import ModelClient, suggest_title, suggest_title_typo


# region await
@pytest.mark.asyncio
async def test_async_mock_records_the_call() -> None:
    client = AsyncMock()
    client.complete.return_value = " 周会复盘 "

    assert await suggest_title(client, "今天的周会") == "周会复盘"
    client.complete.assert_awaited_once_with("给这段对话起标题：今天的周会", max_tokens=20)


@pytest.mark.asyncio
async def test_plain_mock_cannot_be_awaited() -> None:
    with pytest.raises(TypeError) as caught:
        await suggest_title(Mock(), "今天的周会")
    print(caught.value)


# endregion await


# region autospec
@pytest.mark.asyncio
async def test_plain_async_mock_accepts_any_signature() -> None:
    client = AsyncMock()
    client.complete.return_value = "周会复盘"
    assert await suggest_title_typo(client, "今天的周会") == "周会复盘"


@pytest.mark.asyncio
async def test_autospec_checks_signature() -> None:
    client = create_autospec(ModelClient, instance=True)
    client.complete.return_value = "周会复盘"
    with pytest.raises(TypeError) as caught:
        await suggest_title_typo(client, "今天的周会")
    print(caught.value)


# endregion autospec


# region side-effect
@pytest.mark.asyncio
async def test_errors_and_sequences() -> None:
    client = create_autospec(ModelClient, instance=True)
    client.complete.side_effect = [TimeoutError("模型超时"), "周会复盘"]

    with pytest.raises(TimeoutError):
        await suggest_title(client, "今天的周会")
    assert await suggest_title(client, "今天的周会") == "周会复盘"
    assert client.complete.await_count == 2


# endregion side-effect
