import { useCallback, useEffect, useState } from "react";

export function annotationActivity(paper, isRead) {
  const entries = new Map();
  for (const annotation of paper.annotations) {
    const activity = { replies: 0, unanswered: [], unread: [] };
    for (const thread of annotation.threads) {
      for (const message of thread.messages) {
        if (
          message.role !== "assistant" ||
          (message.state && message.state !== "complete") ||
          !message.text.trim() ||
          message.text === message.error
        ) continue;
        activity.replies++;
        if (!isRead(message.id)) {
          activity.unread.push({ threadId: thread.id, messageId: message.id });
        }
      }
    }
    entries.set(annotation.id, activity);
  }
  for (const request of paper.requests) {
    if (request.status === "queued" || request.status === "running") {
      entries.get(request.annotationId)?.unanswered.push({
        threadId: request.threadId,
        messageId: request.userMessageId || request.messageId,
      });
    }
  }
  return entries;
}

export function useReplyReads(paperId) {
  const prefix = `paperbraid-read-reply:${paperId}:`;
  const [seen, setSeen] = useState(() => new Set());
  const remember = useCallback((keys) => {
    setSeen((previous) => {
      const next = new Set([...previous, ...keys]);
      return next.size === previous.size ? previous : next;
    });
  }, []);

  useEffect(() => {
    const onStorage = (event) => {
      if (event.key?.startsWith(prefix) && event.newValue === "1") {
        remember([event.key]);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [prefix, remember]);

  const isRead = useCallback((id) => {
    const key = prefix + id;
    if (seen.has(key)) return true;
    try {
      return localStorage.getItem(key) === "1";
    } catch {
      return false;
    }
  }, [prefix, seen]);

  const markRead = useCallback((ids) => {
    const keys = ids.map((id) => prefix + id);
    for (const key of keys) {
      try {
        localStorage.setItem(key, "1");
      } catch {}
    }
    remember(keys);
  }, [prefix, remember]);

  return { isRead, markRead };
}
