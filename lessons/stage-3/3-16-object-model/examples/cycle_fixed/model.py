from . import views

TITLE = "草稿"


def render() -> str:
    return views.show(TITLE)


if __name__ == "__main__":
    print(render())
