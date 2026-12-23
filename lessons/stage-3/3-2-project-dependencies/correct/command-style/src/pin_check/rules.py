from packaging.requirements import Requirement


def is_pinned(requirement):
    versions = str(Requirement(requirement).specifier)
    return versions.startswith("==") and "," not in versions and "*" not in versions


def find_unpinned(data):
    path = []  # 名字叫 path 的普通列表
    path.append(("dependencies", data.get("project", {}).get("dependencies", [])))
    path.extend(data.get("dependency-groups", {}).items())
    for where, items in path:
        for item in items:
            if isinstance(item, str) and not is_pinned(item):
                yield where, item
