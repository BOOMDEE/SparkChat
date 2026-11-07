import { MessageSquare, UserPlus } from 'lucide-react';
import { t, type Locale } from '../i18n.js';
import type { UserSummary } from '../types.js';
import { Avatar, Button } from './ui.js';

function displayName(person: Pick<UserSummary, 'username' | 'nickname'> | null | undefined, locale: Locale): string {
  return person?.nickname || person?.username || t('unknownUser', locale);
}

export function PersonRow({ person, locale, onOpen, onMessage, onRequest, friend = false, onRemove }: {
  person: UserSummary;
  locale: Locale;
  onOpen: () => void;
  onMessage: () => void;
  onRequest: () => void;
  friend?: boolean;
  onRemove?: () => void;
}) {
  const name = displayName(person, locale);
  return <div className="person-row">
    <button className="person-main focus-ring" onClick={onOpen}>
      <Avatar url={person.avatarUrl} name={name} />
      <span className="person-name">
        <strong>{name}</strong>
        <small>{person.username ? `@${person.username}` : t('profileHidden', locale)}</small>
      </span>
      {person.presence && <span className="presence-pill"><i className={person.presence === 'online' ? 'presence-online' : ''} />{t(person.presence === 'online' ? 'online' : 'recentlyActive', locale)}</span>}
    </button>
    <div className="person-actions">
      {person.canMessage && <Button onClick={onMessage}><MessageSquare size={15} aria-hidden="true" />{t('message', locale)}</Button>}
      {person.canSendFriendRequest && <Button onClick={onRequest}><UserPlus size={15} aria-hidden="true" />{t('addFriend', locale)}</Button>}
      {person.friendRequest === 'outgoing' && <span className="status-pill">{t('requestPending', locale)}</span>}
      {friend && onRemove && person.username && <Button kind="quiet" onClick={onRemove}>{t('removeFriend', locale)}</Button>}
    </div>
  </div>;
}

export function SelectRow({ label, value, options, locale, onChange }: {
  label: string;
  value: string;
  options: string[];
  locale: Locale;
  onChange: (value: string) => void;
}) {
  const labelFor = (option: string) => option === 'all' ? t('allServer', locale)
    : option === 'friends' ? t('friendsServer', locale)
      : option === 'self' ? t('selfOnly', locale)
        : t('closedScope', locale);
  return <label className="select-row">
    <span>{label}</span>
    <select className="focus-ring" value={value} onChange={(event) => onChange(event.target.value)}>
      {options.map((option) => <option value={option} key={option}>{labelFor(option)}</option>)}
    </select>
  </label>;
}
