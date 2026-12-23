"""插件中心：运行时要用到 Plugin。"""

from plugins import Plugin


class Hub:
    def __init__(self) -> None:
        self.names: list[str] = []

    def install(self, plugin: Plugin) -> None:
        plugin.setup(self)
