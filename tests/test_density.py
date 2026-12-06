"""Density checks measure prose, independent of wrapping and Markdown markup."""

import pytest
from fastapi.testclient import TestClient

from kb.checks import check
from kb.config import Config
from kb.server import create_app
from kb.store import Store


def content(body):
    return '---\ntitle: Density\ntype: reference\ndescription: Density example.\nstatus: stable\n---\n\n' + body


@pytest.fixture
def store(tmp_path):
    root = tmp_path / 'knowledge'
    root.mkdir()
    return Store(Config(root=root, data=tmp_path / 'state'))


@pytest.mark.parametrize('kind,limit,wrap', [
    ('paragraph.words', 35, lambda text: text),
    ('list-item.words', 25, lambda text: '- ' + text),
    ('table-cell.words', 15, lambda text: '| Topic |\n| --- |\n| ' + text + ' |'),
])
def test_density_boundaries_warn_without_blocking_or_rewriting(store, kind, limit, wrap):
    assert not check(store, 'new.md', content(wrap(' '.join(['word'] * limit))))['diagnostics']
    raw = content(wrap(' '.join(['word'] * (limit + 1))))
    result = check(store, 'new.md', raw, fix=True)
    assert result['content'] == raw and not result['changed']
    assert result['errors'] == 0 and result['warnings'] == 1
    assert result['diagnostics'][0]['rule'] == kind
    assert f'{limit + 1} prose words' in result['diagnostics'][0]['message']
    assert result['diagnostics'][0]['line'] == (10 if kind == 'table-cell.words' else 8)


def test_paragraph_wrapping_and_blank_lines_define_components(store):
    long = '\n'.join(['one two three'] * 18)
    assert check(store, 'new.md', content(long))['diagnostics'][0]['rule'] == 'paragraph.words'
    assert not check(store, 'new.md', content(long.replace('\n', '\n\n')))['diagnostics']


def test_list_items_include_their_own_paragraphs_but_not_nested_items(store):
    body = '- ' + ' '.join(['parent'] * 16) + '\n\n  ' + ' '.join(['parent'] * 15)
    body += '\n  - ' + ' '.join(['child'] * 31)
    result = check(store, 'new.md', content(body))
    assert [item['rule'] for item in result['diagnostics']] == ['list-item.words', 'list-item.words']
    assert all('31 prose words' in item['message'] for item in result['diagnostics'])
    assert not check(store, 'new.md', content('- Short parent\n  - ' + ' '.join(['child'] * 25)))['diagnostics']


def test_code_math_diagrams_metadata_and_link_destinations_are_excluded(store):
    many = ' '.join(['ignored'] * 80)
    body = f'```python\n{many}\n```\n\n```mermaid\n{many}\n```\n\n$$\n{many}\n$$\n\n'
    body += f'A `{many}` $' + many + '$ and \\(' + many + '\\) example.\n\n'
    body += f'| Code | Math |\n| --- | --- |\n| `{many}` | $' + many + '$ |\n\n'
    body += f'![{many}](https://example.com/image.png)\n\n[Short label](https://example.com/{many.replace(" ", "/")})'
    raw = content(body).replace('Density example.', many)
    assert not check(store, 'new.md', raw)['diagnostics']


def test_emphasis_and_link_labels_are_prose_but_do_not_duplicate_item_warnings(store):
    text = '**' + ' '.join(['bold'] * 20) + '** [' + ' '.join(['label'] * 11) + '](https://example.com)'
    result = check(store, 'new.md', content('- ' + text))
    assert result['warnings'] == 1
    assert result['diagnostics'][0]['rule'] == 'list-item.words'
    assert '31 prose words' in result['diagnostics'][0]['message']


def test_generated_navigation_is_exempt(store):
    for path in ['index.md', 'log.md', 'nested/index.md', 'nested/log.md']:
        assert not check(store, path, content(' '.join(['word'] * 100)))['diagnostics']


class Memory:
    async def status(self):
        return {'available': True, 'message': 'Ready'}

    async def wiki(self):
        pass

    async def write(self, path, text, checksum):
        (self.root / path).write_text(text)


def test_config_and_browser_use_identical_live_limits(store):
    directory = store.root / '.kb'
    directory.mkdir()
    settings = directory / 'config.yaml'
    settings.write_text('limits:\n  paragraph_words: 4\n  list_item_words: 3\n  table_cell_words: 2\n')
    raw = content('one two three four five\n\n- one two three four\n\n| Label |\n| --- |\n| one two three |')
    memory = Memory()
    memory.root = store.root
    with TestClient(create_app(store.config, memory)) as client:
        expected = check(store, 'new.md', raw)
        assert expected['warnings'] == 3
        assert client.post('/api/validate', json={'path': 'new.md', 'content': raw, 'fix': False}).json() == expected
        saved = client.post('/api/note', json={'path': 'new.md', 'content': raw})
        assert saved.status_code == 200
        assert {item['rule'] for item in saved.json()['diagnostics']} == {'paragraph.words', 'list-item.words', 'table-cell.words'}
        assert client.get('/api/config').json()['limits']['list_item_words'] == 3
        settings.write_text('limits:\n  paragraph_words: 1\n')
        assert check(store, 'new.md', content('two words'))['warnings'] == 1
        for invalid in ['0', '-1', 'true', '"many"']:
            settings.write_text(f'limits:\n  paragraph_words: {invalid}\n')
            assert check(store, 'new.md', raw)['diagnostics'][0]['rule'] == 'configuration'
