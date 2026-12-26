// Comment pins, thread popover, composer and the right-panel list.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Comment, FacetDoc } from '@facet/shared';
import { useAuth } from '../app/auth';
import { badgeColors } from '../app/contrast';
import { pageToScreen } from '../editor/engine/viewport';
import { useEditor } from '../editor/state/store';
import {
  MAX_COMMENT_LENGTH,
  filterThreads,
  newComment,
  pinPagePoint,
  timeAgo,
  useThreads,
  type CommentFilter,
  type Thread,
} from './comments';
import { IconCheckCircle, IconEdit, IconSend, IconTrashSmall } from './icons';
import { colorForUser, initials } from './presence';
import { useCollab } from './store';

export function Avatar({ name, color, size = 24 }: { name: string; color: string; size?: number }) {
  return (
    <span
      className="collab-avatar"
      style={{ ...badgeColors(color), width: size, height: size, fontSize: Math.round(size * 0.42) }}
      aria-hidden="true"
    >
      {initials(name)}
    </span>
  );
}

/** Jumps to a thread: switches page, centers its pin and opens it. */
export function jumpToThread(doc: FacetDoc, root: Comment): void {
  const ed = useEditor.getState();
  if (root.pageId !== ed.pageId && doc.getNode(root.pageId)) ed.setPage(root.pageId);
  const p = pinPagePoint(doc, root);
  const z = Math.max(useEditor.getState().viewport.zoom, 0.25);
  const { canvasSize } = useEditor.getState();
  useEditor.getState().setViewport({ zoom: z, x: canvasSize.width / 2 - p.x * z, y: canvasSize.height / 2 - p.y * z });
  useCollab.getState().set({ activeThreadId: root.id, composer: null });
}

// ------------------------------------------------------------------------------------ pins

export function CommentPins({ doc }: { doc: FacetDoc }) {
  const pageId = useEditor((s) => s.pageId);
  const viewport = useEditor((s) => s.viewport);
  const activeId = useCollab((s) => s.activeThreadId);
  const showResolved = useCollab((s) => s.showResolved);
  const threads = useThreads(doc);
  const visible = threads.filter(
    (t) => t.root.pageId === pageId && (!t.root.resolved || showResolved || t.root.id === activeId),
  );
  return (
    <>
      {visible.map((t, i) => {
        const s = pageToScreen(viewport, pinPagePoint(doc, t.root));
        const color = colorForUser(t.root.authorId);
        return (
          <button
            key={t.root.id}
            className="collab-pin"
            data-testid="comment-pin"
            data-resolved={t.root.resolved}
            data-active={t.root.id === activeId}
            style={{ transform: `translate(${s.x}px, ${s.y - 28}px)`, background: t.root.resolved ? 'var(--text-faint)' : color }}
            aria-label={`Comment ${i + 1} by ${t.root.authorName}${t.root.resolved ? ' (resolved)' : ''}: ${t.root.body.slice(0, 60)}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              useCollab.getState().set({ activeThreadId: t.root.id === activeId ? null : t.root.id, composer: null });
            }}
          >
            {t.root.resolved ? <IconCheckCircle size={14} /> : initials(t.root.authorName)}
            {t.replies.length > 0 && <span className="collab-pin-count">{t.replies.length}</span>}
          </button>
        );
      })}
    </>
  );
}

// ------------------------------------------------------------------------------------ popovers

function placePopover(
  anchor: { x: number; y: number },
  canvas: { width: number; height: number },
  size: { width: number; height: number },
): { left: number; top: number } {
  let left = anchor.x + 20;
  if (left + size.width > canvas.width - 8) left = Math.max(8, anchor.x - size.width - 12);
  let top = anchor.y - 36;
  if (top + size.height > canvas.height - 8) top = Math.max(8, canvas.height - size.height - 8);
  return { left, top: Math.max(8, top) };
}

function CommentInput({
  placeholder,
  submitLabel,
  initial = '',
  autoFocus = true,
  onSubmit,
  onCancel,
}: {
  placeholder: string;
  submitLabel: string;
  initial?: string;
  autoFocus?: boolean;
  onSubmit: (body: string) => void;
  onCancel?: () => void;
}) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);
  const ok = value.trim().length > 0;
  const submit = () => {
    if (!ok) return;
    onSubmit(value);
    setValue('');
  };
  return (
    <div className="collab-input">
      <textarea
        ref={ref}
        value={value}
        rows={2}
        maxLength={MAX_COMMENT_LENGTH}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            submit();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            onCancel?.();
          }
        }}
      />
      <div className="collab-input-row">
        {onCancel && (
          <button type="button" className="collab-btn" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button type="button" className="collab-btn collab-btn-primary" disabled={!ok} onClick={submit} aria-label={submitLabel}>
          <IconSend size={13} />
          {submitLabel}
        </button>
      </div>
    </div>
  );
}

function CommentItem({ doc, c, mine }: { doc: FacetDoc; c: Comment; mine: boolean }) {
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const isRoot = c.parentId === null;
  return (
    <li className="collab-comment" data-testid="comment-item">
      <Avatar name={c.authorName} color={colorForUser(c.authorId)} />
      <div className="collab-comment-main">
        <div className="collab-comment-head">
          <strong>{c.authorName}</strong>
          <time dateTime={new Date(c.createdAt).toISOString()}>{timeAgo(c.createdAt)}</time>
          {c.editedAt && <span className="collab-faint">edited</span>}
          {mine && !editing && (
            <span className="collab-comment-actions">
              <button className="collab-iconbtn" aria-label="Edit comment" title="Edit" onClick={() => setEditing(true)}>
                <IconEdit size={13} />
              </button>
              {confirmDelete ? (
                <button
                  className="collab-btn collab-btn-danger"
                  onClick={() => doc.deleteComment(c.id)}
                  onBlur={() => setConfirmDelete(false)}
                  autoFocus
                >
                  {isRoot ? 'Delete thread' : 'Delete'}
                </button>
              ) : (
                <button
                  className="collab-iconbtn"
                  aria-label={isRoot ? 'Delete thread' : 'Delete comment'}
                  title="Delete"
                  onClick={() => (isRoot ? setConfirmDelete(true) : doc.deleteComment(c.id))}
                >
                  <IconTrashSmall size={13} />
                </button>
              )}
            </span>
          )}
        </div>
        {editing ? (
          <CommentInput
            placeholder="Edit comment"
            submitLabel="Save"
            initial={c.body}
            onCancel={() => setEditing(false)}
            onSubmit={(body) => {
              doc.setComment({ ...c, body: body.trim().slice(0, MAX_COMMENT_LENGTH), editedAt: Date.now() });
              setEditing(false);
            }}
          />
        ) : (
          <p className="collab-comment-body">{c.body}</p>
        )}
      </div>
    </li>
  );
}

export function ThreadView({ doc, thread, onClose }: { doc: FacetDoc; thread: Thread; onClose?: () => void }) {
  const { user } = useAuth();
  const readOnly = useEditor((s) => s.readOnly);
  const { root, replies } = thread;
  return (
    <div className="collab-thread">
      <div className="collab-thread-head">
        <span className="collab-thread-title">{root.resolved ? 'Resolved' : 'Comment'}</span>
        <button
          className="collab-btn"
          disabled={readOnly && root.authorId !== user?.id}
          onClick={() => doc.setComment({ ...root, resolved: !root.resolved })}
        >
          <IconCheckCircle size={13} />
          {root.resolved ? 'Reopen' : 'Resolve'}
        </button>
        {onClose && (
          <button className="collab-iconbtn" aria-label="Close thread" onClick={onClose}>
            ×
          </button>
        )}
      </div>
      <ul className="collab-comments">
        {[root, ...replies].map((c) => (
          <CommentItem key={c.id} doc={doc} c={c} mine={!!user && c.authorId === user.id} />
        ))}
      </ul>
      {user && (
        <CommentInput
          placeholder="Reply"
          submitLabel="Reply"
          autoFocus={false}
          onSubmit={(body) =>
            doc.setComment(
              newComment({
                parentId: root.id,
                pageId: root.pageId,
                nodeId: root.nodeId,
                x: root.x,
                y: root.y,
                author: user,
                body,
              }),
            )
          }
        />
      )}
    </div>
  );
}

export function ThreadPopover({ doc }: { doc: FacetDoc }) {
  const activeId = useCollab((s) => s.activeThreadId);
  const viewport = useEditor((s) => s.viewport);
  const canvas = useEditor((s) => s.canvasSize);
  const threads = useThreads(doc);
  const thread = threads.find((t) => t.root.id === activeId);
  useEffect(() => {
    // the thread vanished (deleted by someone): close
    if (activeId && !thread) useCollab.getState().set({ activeThreadId: null });
  }, [activeId, thread]);
  if (!thread) return null;
  const s = pageToScreen(viewport, pinPagePoint(doc, thread.root));
  const pos = placePopover(s, canvas, { width: 300, height: 260 });
  return (
    <div
      className="collab-popover"
      role="dialog"
      aria-label="Comment thread"
      style={pos}
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <ThreadView doc={doc} thread={thread} onClose={() => useCollab.getState().set({ activeThreadId: null })} />
    </div>
  );
}

export function ComposerPopover({ doc }: { doc: FacetDoc }) {
  const { user } = useAuth();
  const composer = useCollab((s) => s.composer);
  const viewport = useEditor((s) => s.viewport);
  const canvas = useEditor((s) => s.canvasSize);
  if (!composer || !user) return null;
  const s = pageToScreen(viewport, { x: composer.px, y: composer.py });
  const pos = placePopover(s, canvas, { width: 280, height: 130 });
  const close = () => useCollab.getState().set({ composer: null });
  return (
    <>
      <span className="collab-pin collab-pin-draft" style={{ transform: `translate(${s.x}px, ${s.y - 28}px)`, background: colorForUser(user.id) }}>
        {initials(user.name)}
      </span>
      <div className="collab-popover" role="dialog" aria-label="New comment" style={pos} onPointerDown={(e) => e.stopPropagation()}>
        <CommentInput
          placeholder="Add a comment"
          submitLabel="Comment"
          onCancel={close}
          onSubmit={(body) => {
            const c = newComment({
              parentId: null,
              pageId: composer.pageId,
              nodeId: composer.nodeId,
              x: composer.x,
              y: composer.y,
              author: user,
              body,
            });
            doc.setComment(c);
            useCollab.getState().set({ composer: null, activeThreadId: c.id });
            useEditor.getState().setTool('move');
          }}
        />
      </div>
    </>
  );
}

// ------------------------------------------------------------------------------------ panel

export function CommentsPanelView() {
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  const activeId = useCollab((s) => s.activeThreadId);
  const showResolved = useCollab((s) => s.showResolved);
  const threads = useThreads(doc);
  const [status, setStatus] = useState<CommentFilter>('open');
  const [thisPage, setThisPage] = useState(false);
  const list = useMemo(
    () => filterThreads(threads, { status, pageId: thisPage ? pageId : null }),
    [threads, status, thisPage, pageId],
  );
  if (!doc) return null;
  const counts = {
    open: threads.filter((t) => !t.root.resolved).length,
    resolved: threads.filter((t) => t.root.resolved).length,
  };
  const pageName = (id: string) => doc.getNode(id)?.name ?? 'Page';
  return (
    <div className="collab-panel">
      <div className="collab-panel-bar" role="tablist" aria-label="Comment filter">
        {(['open', 'resolved', 'all'] as const).map((f) => (
          <button
            key={f}
            role="tab"
            aria-selected={status === f}
            className="collab-chip"
            data-active={status === f}
            onClick={() => setStatus(f)}
          >
            {f === 'open' ? `Open ${counts.open}` : f === 'resolved' ? `Resolved ${counts.resolved}` : 'All'}
          </button>
        ))}
      </div>
      <div className="collab-panel-opts">
        <label>
          <input type="checkbox" checked={thisPage} onChange={(e) => setThisPage(e.target.checked)} /> This page only
        </label>
        <label>
          <input
            type="checkbox"
            checked={showResolved}
            onChange={(e) => useCollab.getState().set({ showResolved: e.target.checked })}
          />{' '}
          Show resolved pins
        </label>
      </div>
      {list.length === 0 ? (
        <p className="collab-empty">
          {threads.length === 0
            ? 'No comments yet. Press C, then click the canvas to leave one.'
            : 'No comments match this filter.'}
        </p>
      ) : (
        <ul className="collab-threads">
          {list.map((t) => (
            <li key={t.root.id}>
              <button
                className="collab-thread-row"
                data-active={t.root.id === activeId}
                data-resolved={t.root.resolved}
                onClick={() => jumpToThread(doc, t.root)}
              >
                <Avatar name={t.root.authorName} color={colorForUser(t.root.authorId)} />
                <span className="collab-thread-text">
                  <span className="collab-thread-meta">
                    <strong>{t.root.authorName}</strong>
                    <time>{timeAgo(t.root.createdAt)}</time>
                    {t.root.resolved && <IconCheckCircle size={12} />}
                  </span>
                  <span className="collab-thread-snippet">{t.root.body}</span>
                  <span className="collab-thread-sub">
                    {t.replies.length > 0 && `${t.replies.length} ${t.replies.length === 1 ? 'reply' : 'replies'}`}
                    {t.replies.length > 0 && t.root.pageId !== pageId && ' · '}
                    {t.root.pageId !== pageId && pageName(t.root.pageId)}
                  </span>
                </span>
              </button>
              {t.root.id === activeId && (
                <div className="collab-thread-inline">
                  <ThreadView doc={doc} thread={t} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
