import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '~/context/AuthContext';
import { useSocketEvent } from '~/context/SocketContext';
import type { ChatSummary, Message } from '~/types';
import { inboxTitle, rememberMessage, shouldNotify, unreadTotal } from '~/utils/notificationPolicy.mjs';

type Permission = NotificationPermission | 'unsupported';

const currentPermission = (): Permission =>
  typeof Notification !== 'undefined' && window.isSecureContext ? Notification.permission : 'unsupported';

/** Notifications use the existing authenticated message event, not a second server request. */
export function useNotifications(chats: ChatSummary[], partnerName?: string) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [permission, setPermission] = useState<Permission>(currentPermission);
  const muteKey = `vedaz-notifications-muted:${user?._id || 'guest'}`;
  const readMuted = () => {
    try { return localStorage.getItem(muteKey) === 'true'; }
    catch { return false; }
  };
  const [muted, setMuted] = useState(readMuted);
  const mutedRef = useRef(muted);
  const seen = useRef(new Set<string>());
  const active = useRef(new Set<Notification>());
  const count = unreadTotal(chats);

  useEffect(() => {
    document.title = inboxTitle(count, partnerName);
    return () => { document.title = 'Vedaz Chat'; };
  }, [count, partnerName]);

  useEffect(() => {
    const refresh = () => setPermission(currentPermission());
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    const notifications = active.current;
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      notifications.forEach((notification) => notification.close());
      notifications.clear();
    };
  }, []);

  useEffect(() => {
    const sync = () => {
      try {
        const next = localStorage.getItem(muteKey) === 'true';
        mutedRef.current = next;
        setMuted(next);
        if (next) active.current.forEach((notification) => notification.close());
      } catch { /* Storage may be unavailable in stricter browsers. */ }
    };
    sync();
    const onStorage = (event: StorageEvent) => {
      if (event.key === muteKey || event.key === null) sync();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [muteKey]);

  const updateMuted = (next: boolean) => {
    mutedRef.current = next;
    setMuted(next);
    try { localStorage.setItem(muteKey, String(next)); }
    catch { /* The setting still works until the tab closes. */ }
    if (next) active.current.forEach((notification) => notification.close());
  };

  // Only called from a user click; never prompt during page load.
  const toggleNotifications = async () => {
    const state = currentPermission();
    if (state === 'unsupported') {
      toast.info('Desktop notifications require a supported browser and HTTPS or localhost.');
      return;
    }
    if (state === 'denied') {
      toast.info('Allow notifications in your browser site settings to enable them.');
      return;
    }
    if (state === 'granted') {
      const next = !mutedRef.current;
      updateMuted(next);
      toast.success(next ? 'Desktop notifications muted' : 'Desktop notifications enabled');
      return;
    }
    try {
      const next = await Notification.requestPermission();
      setPermission(next);
      if (next === 'granted') {
        updateMuted(false);
        toast.success('Desktop notifications enabled');
      }
      else toast.info('Notifications were not enabled. Chat still works normally.');
    } catch {
      toast.error('Could not enable notifications in this browser.');
    }
  };

  useSocketEvent<Message>('newMessageReceived', (message) => {
    if (!rememberMessage(seen.current, message._id)) return;
    // A hidden tab is not being viewed, even when the same chat is selected.
    if (!shouldNotify({
      permission: currentPermission(), muted: mutedRef.current, visibility: document.visibilityState,
      senderId: message.sender, ownId: user?._id,
    })) return;
    const name = chats.find((chat) => chat._id === message.chat)?.partner?.name;
    try {
      const notification = new Notification(name ? `New message from ${name}` : 'New Vedaz Chat message', {
        body: 'Open Vedaz Chat to read it.',
        // A stable tag also replaces a duplicate notification in supporting browsers.
        tag: `vedaz-${user?._id}-${message._id}`,
      });
      active.current.add(notification);
      notification.onclose = () => { active.current.delete(notification); };
      notification.onclick = () => {
        notification.close();
        window.focus();
        navigate(`/chats/${encodeURIComponent(message.chat)}`);
      };
      notification.onerror = () => { active.current.delete(notification); };
    } catch {
      // Some mobile browsers expose Notification but require a service worker.
      // Do not interrupt chat or unread-count updates if native notifications fail.
    }
  });
  return { permission, muted, toggleNotifications };
}
