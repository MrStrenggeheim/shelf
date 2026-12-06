from importlib.resources import files

from kb.checks import check
from kb.render import render
from test_knowledge import store


def test_packaged_reference_template(store):
    kit = files("kb").joinpath("agent_kit")
    assert "(reference.md)" in kit.joinpath("AGENTS.md").read_text()
    content = kit.joinpath("reference.md").read_text()
    assert check(store, "sample.md", content)["diagnostics"] == []
    html = render(store, "sample.md", content)["html"]
    assert '>[1]</a>' in html and '>[2]</a>' in html
    assert '>Sample inventory [1]</a>' in html
    assert "Collection catalog, entry 19" in html.split("Further reading", 1)[1]
