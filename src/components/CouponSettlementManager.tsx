'use client';

import { useListPageSize, useListSort } from '../lib/useListSort';
import { useActionBarSelection } from './TabActionBar';

import ListPagination from './ListPagination';

import { passengerNumber } from '../lib/passengerNumber';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { Search, RefreshCw, X, ChevronUp, ChevronDown } from 'lucide-react';
import { auth } from '../firebase/config';
import { adminApi, AdminApiError } from '../lib/adminApi';

type Driver = { id: string; name: string; carPlate: string };
type Row = { id: string; name: string; amount: number; redeemedAt: number; readableId: string; orderId: string;
  driverId: string; driverName: string; carPlate: string; passengerId: string; passengerName: string; passengerNumber?: string; settledAt: number | null; batchId: string };
type Review = { batchId: string; totalAmount: number; count: number; version: { seconds: number; nanoseconds: number } };
type Preview = { driverId: string; driverName: string; carPlate: string; review: Review };
type Pending = { preview: Preview; request: { action: 'COUPON_CHECKOUT'; operationId: string; driverId: string; review: Review } };
type Cursor = { driverId: string; itemId?: string; batchId?: string; version?: { seconds: number; nanoseconds: number } | null };
type View = 'unsettled' | 'settled' | 'all';
const money = (v: number) => v.toLocaleString('zh-TW');
const date = (v: number) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit',
  day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(v).replaceAll('-', '/');
const journalKey = (uid: string) => `lotus-coupon-checkout:${uid}`;

const defaultSort = { key: 'redeemedAt', direction: 'descending' } as const;
const sortKeys: (keyof Row)[] = ['name', 'amount', 'redeemedAt', 'readableId', 'passengerName', 'passengerNumber', 'carPlate', 'driverName', 'settledAt'];

export default function CouponSettlementManager() {
  const [itemsPerPage, setItemsPerPage] = useListPageSize('couponSettlement');
  const [rows, setRows] = useState<Row[]>([]), [drivers, setDrivers] = useState<Driver[]>([]);
  const [view, setView] = useActionBarSelection<View>('category', 'unsettled');
  const [settledTimeQuery, setSettledTimeQuery] = useState('');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useActionBarSelection<string>('driver', '');
  const selectionOwner = useRef(auth.currentUser?.uid);
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [signedIn, setSignedIn] = useState(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null), [pending, setPending] = useState<Pending | null>(null);
  const [journalBlocked, setJournalBlocked] = useState(false), [page, setPage] = useState(1);
  const [preferredSort, setSort] = useListSort('couponSettlement', sortKeys, defaultSort);
  const sort = view === 'unsettled' && preferredSort.key === 'settledAt' ? defaultSort : preferredSort;
  const scope = useRef(0), sequence = useRef(0), requestLock = useRef(false);
  const dialog = useRef<HTMLDivElement>(null);

  const reload = useCallback(async () => {
    const generation = scope.current, request = ++sequence.current;
    setLoading(true); setError(''); setRows([]); setDrivers([]);
    try {
      const all: Row[] = [], people = new Map<string, Driver>(), seen = new Set<string>();
      let after: Cursor | null = null;
      do {
        const result: { items: Row[]; driver: Driver | null; after: Cursor | null } = await adminApi({ action: 'COUPON_LEDGER', ...(after ? { after } : {}) });
        if (generation !== scope.current || request !== sequence.current) return;
        all.push(...result.items);
        if (result.driver) people.set(result.driver.id, result.driver);
        after = result.after;
        if (after) { const key = JSON.stringify(after); if (seen.has(key)) throw new Error('讀取未完成，請重新整理。'); seen.add(key); }
      } while (after);
      setRows(all); setDrivers([...people.values()]); setPage(1);
    } catch (e) {
      if (generation === scope.current && request === sequence.current) setError((e as Error).message);
    } finally {
      if (generation === scope.current && request === sequence.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, user => {
      scope.current++; sequence.current++; requestLock.current = false;
      setRows([]); setDrivers([]); setPreview(null); setPending(null); setBusy(false); setQuery('');
      if (!user || user.uid !== selectionOwner.current) setSelected('');
      selectionOwner.current = user?.uid;
      setSettledTimeQuery(''); setNotice(''); setError(''); setJournalBlocked(false); setSignedIn(!!user);
      if (!user) { setLoading(false); setError('請先使用管理員 Google 帳號登入。'); return; }
      try {
        const raw = sessionStorage.getItem(journalKey(user.uid));
        if (raw) {
          const saved = JSON.parse(raw) as Pending;
          if (saved.request?.action !== 'COUPON_CHECKOUT' || !saved.request.operationId || !saved.preview?.review
            || saved.request.driverId !== saved.preview.driverId) throw new Error('Invalid journal');
          setPending(saved); setPreview(saved.preview);
          setNotice('有一筆結帳結果待確認，請重試原操作；不需要再次付現。');
        }
      } catch { setJournalBlocked(true); setLoading(false); setError('結帳操作紀錄無法讀取，請先確認瀏覽器儲存狀態。'); return; }
      void reload();
    });
    return () => { scope.current++; sequence.current++; unsubscribe(); };
  }, [reload, setSelected]);

  const modalOpen = preview !== null;
  useEffect(() => {
    if (!modalOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    document.body.classList.add('modal-open'); dialog.current?.focus();
    return () => { document.body.classList.remove('modal-open'); previous?.focus(); };
  }, [modalOpen]);

  const locked = !signedIn || busy || pending !== null || journalBlocked;
  const term = query.trim().toLowerCase();
  const chosen = drivers.find(d => d.id === selected);
  const categoryRows = useMemo(() => rows.filter(row => view === 'all'
    || (row.settledAt === null) === (view === 'unsettled')), [rows, view]);
  const counts = { unsettled: rows.filter(row => row.settledAt === null).length,
    settled: rows.filter(row => row.settledAt !== null).length, all: rows.length };
  const driverOptions = useMemo(() => {
    const grouped = new Map<string, Driver & { count: number }>();
    for (const row of categoryRows) {
      const existing = grouped.get(row.driverId);
      if (existing) existing.count++;
      else grouped.set(row.driverId, { id: row.driverId, name: row.driverName, carPlate: row.carPlate, count: 1 });
    }
    return [...grouped.values()].sort((a, b) => a.carPlate.localeCompare(b.carPlate, 'zh-TW') || a.id.localeCompare(b.id));
  }, [categoryRows]);
  useEffect(() => {
    if (!loading && !error && selected && !driverOptions.some(driver => driver.id === selected)) {
      setSelected('');
    }
  }, [driverOptions, error, loading, selected, setSelected]);
  const filtered = useMemo(() => categoryRows.filter(row => {
    if (selected && row.driverId !== selected) return false;
    if (term && ![row.driverName, row.carPlate, row.passengerName, passengerNumber(row.passengerNumber), row.name, `#${row.readableId}`]
      .some(value => value.toLowerCase().includes(term))) return false;
    const timeTerm = settledTimeQuery.trim().replaceAll('-', '/');
    return view === 'unsettled' || !timeTerm || (row.settledAt !== null && date(row.settledAt).includes(timeTerm));
  }), [categoryRows, view, selected, term, settledTimeQuery]);
  const sorted = useMemo(() => [...filtered].sort((a, b) => {
    const x = sort.key === 'passengerNumber' ? passengerNumber(a.passengerNumber) : a[sort.key];
    const y = sort.key === 'passengerNumber' ? passengerNumber(b.passengerNumber) : b[sort.key];
    const compared = typeof x === 'number' && typeof y === 'number' ? x - y
      : x === null ? -1 : y === null ? 1 : String(x).localeCompare(String(y), 'zh-TW');
    return (sort.direction === 'ascending' ? compared : -compared) || a.id.localeCompare(b.id);
  }), [filtered, sort]);
  const total = filtered.reduce((sum, row) => sum + row.amount, 0);
  const pages = Math.max(1, Math.ceil(sorted.length / itemsPerPage)), currentPage = Math.min(page, pages);
  const fullBatchCount = categoryRows.filter(row => row.driverId === selected).length;
  const partialBatch = !!chosen && view === 'unsettled' && filtered.length !== fullBatchCount;
  const canCheckout = !locked && !loading && !error && view === 'unsettled' && !!chosen && total > 0 && !partialBatch;
  const changeView = (value: View) => {
    setView(value); setSelected(''); setPage(1); setNotice('');
    if (value === 'unsettled') {
      setSettledTimeQuery('');
    }
  };

  const openCheckout = async () => {
    if (!canCheckout || requestLock.current) return;
    requestLock.current = true; setBusy(true); setError(''); setNotice('');
    const generation = scope.current;
    try {
      const value = await adminApi<Preview>({ action: 'COUPON_CHECKOUT_PREVIEW', driverId: selected });
      if (generation !== scope.current) return;
      if (value.review.totalAmount !== total || value.review.count !== filtered.length
        || filtered.some(row => row.batchId !== value.review.batchId)) {
        await reload();
        if (generation === scope.current) setNotice('待結帳資料已更新，請核對最新金額後再按結帳。');
      } else setPreview(value);
    } catch (e) { if (generation === scope.current) setError((e as Error).message); }
    finally { if (generation === scope.current) { requestLock.current = false; setBusy(false); } }
  };

  const checkout = async (saved?: Pending) => {
    const user = auth.currentUser;
    if (!user || requestLock.current || (!saved && !preview)) return;
    const generation = scope.current;
    const operation: Pending = saved ?? { preview: preview!, request: { action: 'COUPON_CHECKOUT', operationId: crypto.randomUUID(), driverId: preview!.driverId, review: preview!.review } };
    // 先持久保存同一操作；儲存失敗不發送，回應遺失可跨換頁重試。
    try { sessionStorage.setItem(journalKey(user.uid), JSON.stringify(operation)); }
    catch { setError('無法保存結帳操作，請確認瀏覽器儲存可用後再試。'); return; }
    requestLock.current = true; setBusy(true); setPending(operation); setError('');
    try {
      const result = await adminApi<{ totalAmount: number; count: number; settledAtMillis: number }>({ ...operation.request });
      if (generation !== scope.current) return;
      sessionStorage.removeItem(journalKey(user.uid));
      setPending(null); setPreview(null);
      setNotice(`已結帳 ${money(result.totalAmount)} 元，共 ${result.count} 張。結帳時間：${date(result.settledAtMillis)}`);
      await reload();
    } catch (e) {
      if (generation !== scope.current) return;
      if (e instanceof AdminApiError && !e.uncertain) {
        // 確定被拒絕才解除本次操作；409不會寫入本次帳務。
        try { sessionStorage.removeItem(journalKey(user.uid)); setPending(null); setPreview(null); }
        catch { setJournalBlocked(true); }
      }
      setError((e as Error).message);
    } finally { if (generation === scope.current) { requestLock.current = false; setBusy(false); } }
  };
  const close = () => { if (!busy && !pending) setPreview(null); };
  const requestSort = (key: keyof Row) => {
    setSort({ key, direction: sort.key === key && sort.direction === 'ascending' ? 'descending' : 'ascending' }); setPage(1);
  };
  const getSortIcon = (key: keyof Row) => {
    if (sort.key !== key) return null;
    const Icon = sort.direction === 'ascending' ? ChevronUp : ChevronDown;
    return <Icon size={14} style={{ display: 'inline', marginLeft: 4, verticalAlign: 'middle' }} />;
  };
  const headers: [keyof Row, string][] = [['name', '優惠券名稱'], ['amount', '折抵金額'], ['redeemedAt', '使用時間'],
    ['readableId', '訂單編號']];
  const feedback = <>{error && <p role="alert" className="coupon-error">{error}</p>}{notice && <p role="status" className="coupon-help">{notice}</p>}</>;

  return <>
    <div className="glass content-sheet animate-fade-in">
      <div className="sheet-title-row">
        <h2 className="sheet-title">優惠券結帳{loading ? '' : ` (${filtered.length})`}</h2>
        <div className="checkout-action"><button className="btn-primary" disabled={!canCheckout} data-syslog="settlement.open" onClick={() => void openCheckout()}>結帳</button>
          {!canCheckout && !loading && <span className="coupon-help">{partialBatch ? '搜尋結果僅包含部分優惠券；請清除搜尋條件，核對完整未結帳批次後再結帳。' : '請選定單一司機並切至未結帳；有待結款才可結帳。'}</span>}</div>
      </div>
      <div className="order-status-toolbar">
        {([['unsettled', '未結帳', 'serving'], ['settled', '已結帳', 'closed'], ['all', '全部', 'all']] as const).map(([value, label, tone]) =>
          <div key={value} className="order-filter-group">
            <button className={`category-pill order-filter order-tone-${tone} ${view === value ? 'active' : ''}`}
              aria-pressed={view === value} disabled={locked} data-syslog={`settlement.filter.${value}`}
              onClick={() => changeView(value)}>{label} ({counts[value]})</button>
            {view === value && <select className={`order-subcategory order-tone-${tone}`} aria-label="篩選司機" value={selected}
              disabled={locked || loading} onChange={e => { setSelected(e.target.value); setPage(1); setNotice(''); }}>
              <option value="">全部司機</option>
              {driverOptions.map(driver => <option key={driver.id} value={driver.id}>
                {driver.carPlate || driver.name || '車牌未提供'} ({driver.count})
              </option>)}
            </select>}
          </div>)}
        <button className="btn-secondary" disabled={locked || loading} data-syslog="settlement.refresh" onClick={() => void reload()}><RefreshCw size={14} />重新整理</button>
      </div>
      <div className="coupon-filterbar">
        <div className="search-wrapper order-search"><Search size={18} className="search-icon" />
          <input className="search-input" aria-label="搜尋內容" value={query} disabled={locked}
            placeholder="搜尋司機姓名、車牌、乘客姓名、乘客編號、優惠券名稱、訂單編號"
            onChange={e => { setQuery(e.target.value); setPage(1); }} /></div>
        {view !== 'unsettled' && <div className="search-wrapper checkout-time-search"><Search size={18} className="search-icon" />
          <input className="search-input" aria-label="搜尋結帳時間" placeholder="搜尋結帳時間，例如 2026/11/15"
            value={settledTimeQuery} disabled={locked} onChange={e => { setSettledTimeQuery(e.target.value); setPage(1); }} /></div>}
      </div>
      {!modalOpen && feedback}
      {loading ? <p className="coupon-empty" role="status">讀取中…</p> : <>
        {!error && <p className="checkout-summary">查詢合計：{money(total)} 元　共 {filtered.length} 張</p>}
        {!filtered.length ? <p className="coupon-empty">{error ? '資料尚未完整載入，請重新整理。' : '目前沒有符合條件的優惠券。'}</p> : <>
          <div className="admin-table-container"><table className="admin-table checkout-table"><thead><tr>
            {headers.map(([key, label]) => <th key={key}><button className="coupon-sort" onClick={() => requestSort(key)}>
              {label}{getSortIcon(key)}</button></th>)}
            <th className="checkout-identity-heading">
              <div className="passenger-heading">
                <button data-syslog="settlement.sort.passengerName" onClick={() => requestSort('passengerName')}>乘客姓名{getSortIcon('passengerName')}</button>
                <span>/</span>
                <button data-syslog="settlement.sort.passengerNumber" onClick={() => requestSort('passengerNumber')}>編號{getSortIcon('passengerNumber')}</button>
              </div>
              <div className="passenger-heading">
                <button data-syslog="settlement.sort.carPlate" onClick={() => requestSort('carPlate')}>車牌{getSortIcon('carPlate')}</button>
                <span>/</span>
                <button data-syslog="settlement.sort.driverName" onClick={() => requestSort('driverName')}>司機{getSortIcon('driverName')}</button>
              </div>
            </th>
            {view !== 'unsettled' && <th><button className="coupon-sort" onClick={() => requestSort('settledAt')}>結帳時間{getSortIcon('settledAt')}</button></th>}
          </tr></thead><tbody>{sorted.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage).map(row => <tr key={row.id}>
            <td className="coupon-name">{row.name}</td><td>{money(row.amount)} 元</td><td>{date(row.redeemedAt)}</td>
            <td>{row.readableId ? `#${row.readableId}` : '尚未提供'}</td>
            <td><div className="order-cell-stack">
              <div className="order-passenger"><strong>{row.passengerName || '未提供'}</strong>
                <span className="order-passenger-number">{passengerNumber(row.passengerNumber) || '—'}</span></div>
              <div className="order-driver">{row.carPlate && <span className="order-plate">{row.carPlate}</span>}
                <span>{row.driverName || '未提供'}</span></div>
            </div></td>{view !== 'unsettled' && <td>{row.settledAt === null ? '未結帳' : date(row.settledAt)}</td>}
          </tr>)}</tbody></table></div>
          <ListPagination totalItems={sorted.length} currentPage={currentPage} itemsPerPage={itemsPerPage}
            onPageChange={setPage} onPageSizeChange={setItemsPerPage} />
        </>}
      </>}
    </div>
    {preview && <div className="modal-overlay coupon-overlay"><div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="checkout-title"
      className="glass modal-content coupon-modal" onKeyDown={e => {
        if (e.key === 'Escape') { e.preventDefault(); close(); }
        if (e.key !== 'Tab') return;
        const nodes = [...(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])];
        const first = nodes[0], last = nodes[nodes.length - 1];
        if (!first) { e.preventDefault(); return; }
        if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && (document.activeElement === last || document.activeElement === dialog.current)) { e.preventDefault(); first.focus(); }
      }}>
      <div className="modal-header"><h3 id="checkout-title" className="modal-title">確認優惠券結帳</h3>
        <button className="tab-close-btn" aria-label="關閉" disabled={busy || !!pending} onClick={close}><X size={18} /></button></div>
      <p>{preview.driverName} · {preview.carPlate || '車牌未提供'}</p>
      <p className="checkout-summary">待結金額：{money(preview.review.totalAmount)} 元　共 {preview.review.count} 張</p>
      <p className="coupon-help">本次將結帳這位司機的全部未結帳優惠券。請先付現給司機，再確認結帳。</p>
      {feedback}
      <div className="modal-footer"><button className="btn-secondary" disabled={busy || !!pending} onClick={close}>取消</button>
        <button className="btn-primary" disabled={busy || journalBlocked} data-syslog="settlement.confirm" onClick={() => void checkout(pending ?? undefined)}>
          {busy ? '處理中…' : pending ? '重試原操作（不重複結帳）' : '已付現，確認結帳'}</button></div>
    </div></div>}
  </>;
}
