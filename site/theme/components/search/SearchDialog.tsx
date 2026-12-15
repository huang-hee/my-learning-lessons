import type { Lesson } from '@mll/curriculum';
import { removeBase, withBase } from '@rspress/core/runtime';
import { useLinkNavigate, type DefaultMatchResult, type MatchResult } from '@rspress/core/theme';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../../icons/Icon.tsx';
import { useFocusTrap } from '../../layout/useFocusTrap.ts';
import { findLessonByPath } from '../../lib/curriculum.ts';
import { curriculum, ROADMAP_HREF } from '../../lib/data.ts';
import { LinkButton } from '../pages/LinkButton.tsx';
import {
  normalizeQuery,
  resultSummary,
  toLessonResults,
  type LessonResult,
} from './search-results.ts';
import { useSearchEngine } from './search-engine.tsx';
import './search.css';

const SUGGESTIONS = ['断线续传', '事件循环'];
/** 框架默认每个索引字段只取 7 条，课程多了会漏，放宽一些 */
const SEARCH_LIMIT = 30;
const DEBOUNCE_MS = 150;

const isDefaultGroup = (group: MatchResult[number]): group is DefaultMatchResult =>
  String(group.renderType) === 'default';

const resolveLesson = (link: string) => findLessonByPath(curriculum, removeBase(link));
const lessonOrder = (lesson: Lesson) =>
  curriculum.lessons.findIndex((item) => item.id === lesson.id);

interface SearchState {
  query: string;
  results: LessonResult[];
  failed: boolean;
}

/**
 * 索引加载与匹配都交给框架（经 search-engine 封装，与内置搜索同一套 FlexSearch 索引），
 * 这里只负责把结果对应到课程并按设计稿渲染。
 */
function useLessonSearch(rawQuery: string) {
  const { status, search } = useSearchEngine();
  const initialized = status === 'ready';
  const searchRef = useRef(search);
  useEffect(() => {
    searchRef.current = search;
  });
  const query = normalizeQuery(rawQuery);
  const [state, setState] = useState<SearchState | null>(null);

  useEffect(() => {
    if (!query || !initialized) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const run = searchRef.current;
      if (!run) return;
      run(query, SEARCH_LIMIT)
        .then((matched) => {
          if (cancelled) return;
          const hits = matched.filter(isDefaultGroup).flatMap((group) => group.result);
          setState({
            query,
            results: toLessonResults(hits, query, resolveLesson, lessonOrder),
            failed: false,
          });
        })
        .catch(() => {
          if (!cancelled) setState({ query, results: [], failed: true });
        });
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, initialized]);

  const settled = state !== null && state.query === query;
  return {
    query,
    status,
    initialized,
    state: query ? state : null,
    settled,
    // 新搜索词还没搜完：屏幕上是上一个词的结果，不能被打开
    stale: query !== '' && state !== null && !settled,
  };
}

function ResultItem({
  result,
  id,
  selected,
  onHover,
  onOpen,
}: {
  result: LessonResult;
  id: string;
  selected: boolean;
  onHover: () => void;
  onOpen: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  return (
    <li
      id={id}
      role="option"
      aria-selected={selected}
      className={`mll-search-result${selected ? ' is-selected' : ''}`}
      onMouseMove={onHover}
    >
      {/* 焦点留在输入框（组合框模式），链接不进 Tab 顺序，只供鼠标和触屏点击。
          不用框架的 Link：它对站内绝对路径不理会 preventDefault，旧结果置灰时拦不住点击 */}
      <a
        className="mll-search-result__link"
        href={withBase(removeBase(result.link))}
        tabIndex={-1}
        // 按下鼠标时不让链接拿走焦点：焦点一离开输入框，方向键和 Enter 就失灵。
        // 只拦按下这一步的默认行为，点击、⌘ / 中键新标签打开和右键菜单都不受影响
        onMouseDown={(event) => event.preventDefault()}
        onClick={onOpen}
      >
        <span className="mll-search-result__body">
          <span className="mll-search-result__title-row">
            <span className="mll-search-result__number">{result.lesson.id}</span>
            <span className="mll-search-result__title">{result.lesson.title}</span>
            {result.section && <span className="mll-search-result__section">{result.section}</span>}
          </span>
          <span className="mll-search-result__snippet">
            {result.snippet.map((part, index) =>
              part.hit ? (
                <mark key={index} className="mll-search-result__mark">
                  {part.text}
                </mark>
              ) : (
                <span key={index}>{part.text}</span>
              ),
            )}
          </span>
        </span>
        {selected && (
          <span className="mll-search-result__enter" aria-hidden="true">
            打开<kbd className="mll-search-kbd mll-search-kbd--accent">Enter</kbd>
          </span>
        )}
      </a>
    </li>
  );
}

export function SearchDialog({ onClose }: { onClose: () => void }) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const baseId = useId();
  const listId = `${baseId}-list`;
  const [rawQuery, setRawQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const navigate = useLinkNavigate();
  const { query, status, initialized, state, settled, stale } = useLessonSearch(rawQuery);
  const results = state?.results ?? [];
  const hasResults = results.length > 0;

  useFocusTrap(true, overlayRef, onClose, inputRef);

  // 新结果到达时选中第一条：在渲染中按「上一次的结果」比较后调整，避免 effect 里同步 setState
  const [selectedFor, setSelectedFor] = useState(state);
  if (selectedFor !== state) {
    setSelectedFor(state);
    setSelected(0);
  }

  useEffect(() => {
    const option = listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    option?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // 输入法组字中的 Enter 只用来确认文字（Safari 组字时 keyCode 为 229）
    if (event.nativeEvent.isComposing || event.keyCode === 229 || !hasResults) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setSelected((index) => (index + 1) % results.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setSelected((index) => (index - 1 + results.length) % results.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      // 新词还没搜完时屏幕上是旧结果，不打开
      if (stale) return;
      const result = results[selected];
      if (!result) return;
      onClose();
      void navigate(result.link);
    }
  };

  const applySuggestion = (word: string) => {
    setRawQuery(word);
    inputRef.current?.focus();
  };

  let body: ReactNode;
  let announcement = '';
  if (!query) {
    body = (
      <div className="mll-search-panel__hint">
        <p>可以搜索已上线课程的课程名和正文。试试：</p>
        <div className="mll-search-panel__suggestions">
          {SUGGESTIONS.map((word) => (
            <button
              key={word}
              type="button"
              className="mll-button mll-button--secondary mll-button--sm"
              onClick={() => applySuggestion(word)}
            >
              <Icon name="search" />
              {word}
            </button>
          ))}
        </div>
      </div>
    );
  } else if (status === 'unavailable') {
    announcement = '搜索暂时不可用';
    body = <p className="mll-search-panel__status">搜索暂时不可用，请刷新页面。</p>;
  } else if (!initialized || (!state && !settled)) {
    body = (
      <p className="mll-search-panel__status">{initialized ? '正在搜索…' : '正在加载搜索索引…'}</p>
    );
  } else if (state?.failed) {
    announcement = '搜索出错';
    body = <p className="mll-search-panel__status">搜索出错了，请刷新页面后重试。</p>;
  } else if (!hasResults) {
    announcement = settled ? '没有找到相关内容' : '';
    body = (
      <div className="mll-search-panel__empty">
        <Icon name="search" size={20} />
        <p className="mll-search-panel__empty-title">没有找到相关内容</p>
        <p className="mll-search-panel__empty-desc">
          换个关键词，或在学习路线里按阶段查找。目前只能搜到已上线的课程。
        </p>
        <LinkButton href={ROADMAP_HREF} variant="secondary" icon="map" onClick={onClose}>
          查看学习路线
        </LinkButton>
      </div>
    );
  } else {
    const summary = resultSummary(results);
    announcement = settled ? summary : '';
    body = (
      <div className="mll-search-panel__results">
        <p className="mll-search-panel__count">{stale ? '正在搜索…' : summary}</p>
        <ul
          id={listId}
          ref={listRef}
          role="listbox"
          aria-label="搜索结果"
          aria-busy={stale}
          className={`mll-search-panel__list${stale ? ' is-stale' : ''}`}
        >
          {results.map((result, index) => (
            <ResultItem
              key={result.key}
              id={`${baseId}-option-${index}`}
              result={result}
              selected={index === selected}
              onHover={() => setSelected(index)}
              onOpen={(event) => {
                // 新窗口、新标签页打开交给浏览器
                if (
                  event.button !== 0 ||
                  event.metaKey ||
                  event.ctrlKey ||
                  event.shiftKey ||
                  event.altKey
                ) {
                  return;
                }
                event.preventDefault();
                // 旧结果置灰期间点击无效
                if (stale) return;
                onClose();
                void navigate(result.link);
              }}
            />
          ))}
        </ul>
      </div>
    );
  }

  return createPortal(
    <div
      ref={overlayRef}
      className="mll-search-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="mll-search-panel" role="dialog" aria-modal="true" aria-label="搜索课程">
        <div className="mll-search-panel__input-row">
          <label className="mll-search-panel__field">
            <Icon name="search" size={20} />
            <span className="mll-visually-hidden">搜索课程名和正文</span>
            <input
              ref={inputRef}
              className="mll-search-panel__input"
              type="search"
              role="combobox"
              aria-expanded={hasResults}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={hasResults ? `${baseId}-option-${selected}` : undefined}
              placeholder="搜索课程名和正文"
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="search"
              value={rawQuery}
              onChange={(event) => setRawQuery(event.target.value)}
              onKeyDown={onKeyDown}
            />
          </label>
          <button
            type="button"
            className="mll-search-panel__esc"
            aria-label="关闭搜索"
            onClick={onClose}
          >
            <kbd className="mll-search-kbd">Esc</kbd>
          </button>
          <button type="button" className="mll-search-panel__cancel" onClick={onClose}>
            取消
          </button>
        </div>
        <div className="mll-search-panel__body">{body}</div>
        <div className="mll-search-panel__keys" aria-hidden="true">
          {hasResults && (
            <>
              <span className="mll-search-panel__key">
                <kbd className="mll-search-kbd">↑ ↓</kbd>选择
              </span>
              <span className="mll-search-panel__key">
                <kbd className="mll-search-kbd">Enter</kbd>打开
              </span>
            </>
          )}
          <span className="mll-search-panel__key">
            <kbd className="mll-search-kbd">Esc</kbd>关闭
          </span>
        </div>
        <p className="mll-visually-hidden" role="status" aria-live="polite">
          {announcement}
        </p>
      </div>
    </div>,
    document.body,
  );
}
