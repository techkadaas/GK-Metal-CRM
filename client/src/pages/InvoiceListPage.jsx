import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { NavLink, useSearchParams, useNavigate } from 'react-router-dom';
import {
  PlusCircle,
  Search,
  Filter,
  ArrowUpDown,
  Download,
  Printer,
  Eye,
  Edit,
  Copy,
  Trash2,
  Calendar,
  XCircle,
  FileSpreadsheet,
  CheckCircle2,
  RefreshCw
} from 'lucide-react';
import { api } from '../services/api';
import { formatINR, formatDate, formatInvoiceNumber } from '../utils/formatters';
import InvoiceStatusBadge from '../components/invoice/InvoiceStatusBadge';
import { useToast } from '../context/ToastContext';
import DateRangeFilter from '../components/common/DateRangeFilter';
import { isDateInRange, formatDateRangeLabel } from '../utils/dateFilters';

const INVOICE_FILTERS_STORAGE_KEY = 'gkmetal_invoices_filters_v1';

function readSavedInvoiceFilters() {
  try {
    const raw = sessionStorage.getItem(INVOICE_FILTERS_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export default function InvoiceListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();

  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [deleteConfirmInv, setDeleteConfirmInv] = useState(null);
  const [deleting, setDeleting] = useState(false);

  // Restore saved search/filter state unless explicit URL query params override it
  const initialSaved = useMemo(() => readSavedInvoiceFilters(), []);
  const hasUrlDateParams = Boolean(searchParams.get('period') || searchParams.get('startDate') || searchParams.get('endDate'));

  // Filters state
  const statusFilter = searchParams.get('status') || 'All';
  const [searchQuery, setSearchQuery] = useState(() =>
    searchParams.get('search') ?? initialSaved.searchQuery ?? ''
  );
  const [sortBy, setSortBy] = useState(() =>
    searchParams.get('sortBy') || initialSaved.sortBy || 'invoiceNumber'
  );
  const [sortOrder, setSortOrder] = useState(() =>
    searchParams.get('sortOrder') || initialSaved.sortOrder || 'desc'
  );
  const [startDate, setStartDate] = useState(() =>
    hasUrlDateParams ? (searchParams.get('startDate') || '') : (initialSaved.startDate || '')
  );
  const [endDate, setEndDate] = useState(() =>
    hasUrlDateParams ? (searchParams.get('endDate') || '') : (initialSaved.endDate || '')
  );
  const [preset, setPreset] = useState(() => {
    if (hasUrlDateParams) {
      return searchParams.get('period') || (searchParams.get('startDate') ? 'custom' : 'all');
    }
    return initialSaved.preset || (initialSaved.startDate ? 'custom' : 'all');
  });

  // Persist search & filter state so returning from an invoice keeps everything intact
  useEffect(() => {
    try {
      sessionStorage.setItem(
        INVOICE_FILTERS_STORAGE_KEY,
        JSON.stringify({
          searchQuery,
          sortBy,
          sortOrder,
          preset,
          startDate,
          endDate
        })
      );
    } catch {
      // Ignore storage quota/privacy errors
    }
  }, [searchQuery, sortBy, sortOrder, preset, startDate, endDate]);

  const statusTabs = [
    { label: 'All', value: 'All' }
  ];

  const fetchInvoices = async (queryOverride, filterOverride) => {
    try {
      setLoading(true);
      const params = {};
      if (statusFilter && statusFilter !== 'All') {
        params.status = statusFilter;
      }
      if (queryOverride !== undefined && queryOverride) {
        params.search = queryOverride;
      }
      if (sortBy) params.sortBy = sortBy;
      if (sortOrder) params.sortOrder = sortOrder;

      const activeStart = filterOverride?.startDate !== undefined ? filterOverride.startDate : startDate;
      const activeEnd = filterOverride?.endDate !== undefined ? filterOverride.endDate : endDate;
      if (activeStart) params.startDate = activeStart;
      if (activeEnd) params.endDate = activeEnd;

      const res = await api.getInvoices(params);
      if (res.success && res.data) {
        setInvoices(res.data);
      }
    } catch (e) {
      toast.error('Failed to load invoices');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchInvoices();
  }, [statusFilter, sortBy, sortOrder, startDate, endDate]);

  const handleDateFilterChange = (filter) => {
    setPreset(filter.preset);
    setStartDate(filter.startDate);
    setEndDate(filter.endDate);

    const newParams = new URLSearchParams(searchParams);
    if (filter.preset && filter.preset !== 'all') {
      newParams.set('period', filter.preset);
    } else {
      newParams.delete('period');
    }

    if (filter.startDate) {
      newParams.set('startDate', filter.startDate);
    } else {
      newParams.delete('startDate');
    }

    if (filter.endDate) {
      newParams.set('endDate', filter.endDate);
    } else {
      newParams.delete('endDate');
    }

    setSearchParams(newParams, { replace: true });
    fetchInvoices(undefined, filter);
  };

  // Real-time filtered invoices based on company name, invoice number, etc.
  const filteredInvoices = useMemo(() => {
    return invoices.filter((inv) => {
      // Status filter
      if (statusFilter && statusFilter !== 'All') {
        if (inv.status?.toLowerCase() !== statusFilter.toLowerCase()) return false;
      }

      // Search query filter (matches company name, invoice number, GSTIN, test report, contact, etc.)
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const invNo = String(inv.invoiceNumber || '').toLowerCase();
        const formattedInvNo = formatInvoiceNumber(inv.invoiceNumber).toLowerCase();
        const seq = String(inv.sequenceNumber || '');
        const buyerCompany = String(inv.buyerSnapshot?.companyName || inv.customer?.companyName || '').toLowerCase();
        const buyerGstin = String(inv.buyerSnapshot?.gstin || '').toLowerCase();
        const buyerContact = String(inv.buyerSnapshot?.contactPerson || '').toLowerCase();
        const buyerPhone = String(inv.buyerSnapshot?.phone || '').toLowerCase();
        const testReport = String(inv.metadata?.testReportRef || '').toLowerCase();
        const buyerOrder = String(inv.metadata?.buyerOrderNo || '').toLowerCase();
        const itemsDesc = Array.isArray(inv.items)
          ? inv.items.map(it => it.description || '').join(' ').toLowerCase()
          : '';

        const matches =
          invNo.includes(q) ||
          formattedInvNo.includes(q) ||
          seq.includes(q) ||
          buyerCompany.includes(q) ||
          buyerGstin.includes(q) ||
          buyerContact.includes(q) ||
          buyerPhone.includes(q) ||
          testReport.includes(q) ||
          buyerOrder.includes(q) ||
          itemsDesc.includes(q);

        if (!matches) return false;
      }

      // Date range filter
      if (startDate || endDate) {
        if (!isDateInRange(inv.invoiceDate || inv.createdAt, startDate, endDate)) {
          return false;
        }
      }

      return true;
    });
  }, [invoices, statusFilter, searchQuery, startDate, endDate]);

  // Sorted invoices in sequential order
  const sortedInvoices = useMemo(() => {
    const parseSeq = (inv) => {
      if (!inv) return 0;
      const numStr = String(inv.invoiceNumber || '').trim();
      const m = numStr.match(/(?:^|\/)(\d+)\s*$/);
      if (m) {
        const val = parseInt(m[1], 10);
        if (val > 0 && val < 100000) return val;
      }
      return Number(inv.sequenceNumber) || 0;
    };

    const list = [...filteredInvoices];
    list.sort((a, b) => {
      if (sortBy === 'amount') {
        const diff = (a.grandTotal || 0) - (b.grandTotal || 0);
        return sortOrder === 'asc' ? diff : -diff;
      }
      if (sortBy === 'date') {
        const timeA = new Date(a.invoiceDate || a.createdAt || 0).getTime();
        const timeB = new Date(b.invoiceDate || b.createdAt || 0).getTime();
        if (timeA !== timeB) {
          return sortOrder === 'asc' ? timeA - timeB : timeB - timeA;
        }
      }
      // Invoice number natural sequential order
      const seqA = parseSeq(a);
      const seqB = parseSeq(b);
      if (seqA !== seqB) {
        return sortOrder === 'asc' ? seqA - seqB : seqB - seqA;
      }
      return sortOrder === 'asc'
        ? String(a.invoiceNumber || '').localeCompare(String(b.invoiceNumber || ''), undefined, { numeric: true })
        : String(b.invoiceNumber || '').localeCompare(String(a.invoiceNumber || ''), undefined, { numeric: true });
    });
    return list;
  }, [filteredInvoices, sortBy, sortOrder]);

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    fetchInvoices();
  };

  const handleTabChange = (val) => {
    if (val === 'All') {
      searchParams.delete('status');
    } else {
      searchParams.set('status', val);
    }
    setSearchParams(searchParams);
  };

  const handleDuplicate = async (id, invNum) => {
    try {
      const res = await api.duplicateInvoice(id);
      if (res.success && res.data) {
        toast.success(`Duplicated ${invNum} as new draft ${res.data.invoiceNumber}`);
        navigate(`/invoices/${res.data._id}`);
      }
    } catch (e) {
      toast.error('Failed to duplicate invoice');
    }
  };

  const handleDeleteInvoice = async () => {
    if (!deleteConfirmInv) return;
    try {
      setDeleting(true);
      const res = await api.deleteInvoice(deleteConfirmInv._id, true);
      if (res.success) {
        toast.success(`Deleted invoice ${formatInvoiceNumber(deleteConfirmInv.invoiceNumber)}`);
        setDeleteConfirmInv(null);
        fetchInvoices();
      }
    } catch (e) {
      toast.error(e.message || 'Failed to delete invoice');
    } finally {
      setDeleting(false);
    }
  };

  const handleCancelInvoice = async (id, invNum) => {
    if (window.confirm(`Are you sure you want to mark ${invNum} as Cancelled?`)) {
      try {
        const res = await api.deleteInvoice(id, false);
        if (res.success) {
          toast.success(`Invoice ${invNum} marked as Cancelled`);
          fetchInvoices();
        }
      } catch (e) {
        toast.error('Failed to cancel invoice');
      }
    }
  };

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">Invoices</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Create, manage and track all GST tax invoices
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={fetchInvoices}
            className="p-2 text-slate-500 hover:text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg shadow-xs transition"
            title="Refresh Invoices"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-sky-600' : ''}`} />
          </button>

          <NavLink
            to="/invoices/create"
            className="flex items-center gap-2 px-4 py-2 bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs rounded-lg shadow-sm transition active:scale-[0.98] border border-sky-400/30"
          >
            <PlusCircle className="w-4 h-4" />
            <span>+ Create Invoice</span>
          </NavLink>
        </div>
      </div>

      {/* Main Container */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        {/* Status Tabs */}
        <div className="border-b border-slate-200 px-4 bg-slate-50/70 flex items-center gap-1 overflow-x-auto">
          {statusTabs.map((tab) => {
            const isActive = (tab.value === 'All' && !searchParams.get('status')) || searchParams.get('status') === tab.value;
            return (
              <button
                key={tab.value}
                onClick={() => handleTabChange(tab.value)}
                className={`px-3.5 py-3 text-xs font-semibold whitespace-nowrap transition border-b-2 ${
                  isActive
                    ? 'border-sky-600 text-sky-700 bg-white'
                    : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-100/50'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Toolbar & Filter Matrix */}
        <div className="p-4 border-b border-slate-200 bg-white space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            {/* Search Input Form */}
            <form onSubmit={handleSearchSubmit} className="relative flex-1 max-w-lg">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
              <input
                type="text"
                placeholder="Search company name, invoice number, GSTIN..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-8 py-2 bg-slate-50/70 border border-slate-200 rounded-lg text-xs font-medium text-slate-800 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 transition"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 p-0.5 rounded cursor-pointer"
                  title="Clear search"
                >
                  <XCircle className="w-3.5 h-3.5" />
                </button>
              )}
            </form>

            {/* Sorting & Counter */}
            <div className="flex items-center gap-3 shrink-0">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-500 shrink-0">Sort:</span>
                <select
                  value={`${sortBy}-${sortOrder}`}
                  onChange={(e) => {
                    const [f, o] = e.target.value.split('-');
                    setSortBy(f);
                    setSortOrder(o);
                  }}
                  className="px-3 py-2 border border-slate-200 rounded-lg text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 bg-white cursor-pointer"
                >
                  <option value="invoiceNumber-desc">Invoice No (Newest First)</option>
                  <option value="invoiceNumber-asc">Invoice No (Oldest First)</option>
                  <option value="date-desc">Date (Newest First)</option>
                  <option value="date-asc">Date (Oldest First)</option>
                  <option value="amount-desc">Highest Amount</option>
                  <option value="amount-asc">Lowest Amount</option>
                </select>
              </div>

              <span className="text-xs font-mono text-slate-500 pl-2 border-l border-slate-200">
                Found <strong>{sortedInvoices.length}</strong> {sortedInvoices.length === 1 ? 'invoice' : 'invoices'}
              </span>
            </div>
          </div>

          {/* Date Range Filter Row */}
          <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <DateRangeFilter
              preset={preset}
              startDate={startDate}
              endDate={endDate}
              onChange={handleDateFilterChange}
            />

            <div className="flex items-center gap-2 text-xs text-slate-500 self-start sm:self-auto">
              <span className="font-semibold text-slate-400 text-[11px] uppercase tracking-wider">Scope:</span>
              <span className="px-2.5 py-1 rounded-md bg-slate-50 border border-slate-200 font-mono font-bold text-slate-700 text-xs">
                {formatDateRangeLabel(startDate, endDate)}
              </span>
            </div>
          </div>
        </div>

        {/* Invoices Data Table (No horizontal scroll, clean proportional layout) */}
        <div className="w-full overflow-hidden">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-600 font-bold uppercase text-[10px] tracking-wider">
                <th className="py-3 px-4 w-[16%]">Invoice No.</th>
                <th className="py-3 px-3 w-[26%]">Buyer / Customer</th>
                <th className="py-3 px-3 w-[12%]">Date</th>
                <th className="py-3 px-3 text-right w-[11%]">Taxable (₹)</th>
                <th className="py-3 px-3 text-right w-[10%]">GST (₹)</th>
                <th className="py-3 px-3 text-right w-[12%]">Grand Total (₹)</th>
                <th className="py-3 px-3 text-center w-[10%]">Payment</th>
                <th className="py-3 px-4 text-center w-[8%]">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sortedInvoices.length > 0 ? (
                sortedInvoices.map((inv) => (
                  <tr key={inv._id} className="hover:bg-slate-50/80 transition group">
                    {/* Invoice No */}
                    <td className="py-3 px-4">
                      <NavLink
                        to={`/invoices/${inv._id}`}
                        className="font-mono font-bold text-sky-700 hover:text-sky-800 hover:underline block truncate"
                      >
                        {formatInvoiceNumber(inv.invoiceNumber)}
                      </NavLink>
                      {inv.metadata?.testReportRef && (
                        <span className="text-[10px] text-slate-400 font-mono block truncate">
                          TR: {inv.metadata.testReportRef}
                        </span>
                      )}
                    </td>

                    {/* Buyer */}
                    <td className="py-3 px-3">
                      <div className="font-semibold text-slate-900 truncate">
                        {inv.buyerSnapshot?.companyName}
                      </div>
                      <div className="text-[10px] text-slate-500 font-mono truncate">
                        GST: {inv.buyerSnapshot?.gstin || '—'}
                      </div>
                    </td>

                    {/* Date */}
                    <td className="py-3 px-3 text-slate-700 whitespace-nowrap font-mono">
                      {formatDate(inv.invoiceDate)}
                    </td>

                    {/* Taxable Subtotal */}
                    <td className="py-3 px-3 text-right font-mono text-slate-700 whitespace-nowrap">
                      {formatINR(inv.taxableTotal || inv.subtotal)}
                    </td>

                    {/* Total GST */}
                    <td className="py-3 px-3 text-right font-mono text-slate-600 whitespace-nowrap">
                      {formatINR(inv.totalTax || (inv.cgstAmount + inv.sgstAmount + inv.igstAmount))}
                    </td>

                    {/* Grand Total */}
                    <td className="py-3 px-3 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                      {formatINR(inv.grandTotal)}
                    </td>

                    {/* Payment Status */}
                    <td className="py-3 px-3 text-center whitespace-nowrap">
                      <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-semibold ${
                        inv.paymentStatus === 'Paid'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/60'
                          : inv.paymentStatus === 'Partially Paid'
                          ? 'bg-blue-50 text-blue-700 border border-blue-200/60'
                          : 'bg-amber-50 text-amber-800 border border-amber-200/60'
                      }`}>
                        {inv.paymentStatus || 'Unpaid'}
                      </span>
                    </td>

                    {/* Row Actions */}
                    <td className="py-3 px-4 text-center whitespace-nowrap">
                      <div className="flex items-center justify-center gap-1.5">
                        <NavLink
                          to={`/invoices/${inv._id}`}
                          title="View Details"
                          className="p-1.5 text-slate-500 hover:text-sky-600 hover:bg-slate-100 rounded-md transition"
                        >
                          <Eye className="w-4 h-4" />
                        </NavLink>

                        <NavLink
                          to={`/invoices/${inv._id}/edit`}
                          title="Edit Invoice"
                          className="p-1.5 text-slate-500 hover:text-amber-600 hover:bg-slate-100 rounded-md transition"
                        >
                          <Edit className="w-4 h-4" />
                        </NavLink>

                        <button
                          onClick={() => setDeleteConfirmInv(inv)}
                          title="Delete Invoice"
                          className="p-1.5 text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-md transition"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan="8" className="py-12 text-center text-slate-400">
                    {searchQuery.trim() ? (
                      <div className="space-y-2">
                        <p className="text-slate-600 font-medium">
                          No invoices matching &ldquo;<span className="text-slate-900 font-bold">{searchQuery}</span>&rdquo;
                        </p>
                        <button
                          type="button"
                          onClick={() => setSearchQuery('')}
                          className="text-xs text-sky-600 hover:text-sky-700 font-semibold underline cursor-pointer"
                        >
                          Clear search query
                        </button>
                      </div>
                    ) : (preset !== 'all' || startDate || endDate) ? (
                      <div className="space-y-2">
                        <p className="text-slate-600 font-medium">
                          No invoices found for the period <span className="font-bold text-slate-800">{formatDateRangeLabel(startDate, endDate)}</span>.
                        </p>
                        <button
                          type="button"
                          onClick={() => handleDateFilterChange({ preset: 'all', startDate: '', endDate: '' })}
                          className="text-xs text-sky-600 hover:text-sky-700 font-semibold underline cursor-pointer"
                        >
                          Reset period filter
                        </button>
                      </div>
                    ) : (
                      'No invoices matching the selected filters.'
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Delete Invoice Confirmation Dialog */}
      {deleteConfirmInv && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-fade-in">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-xl border border-slate-200 p-6 space-y-4">
            <div className="w-10 h-10 rounded-full bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600">
              <Trash2 className="w-5 h-5" />
            </div>

            <div>
              <h3 className="text-sm font-bold text-slate-900">Delete Invoice?</h3>
              <p className="text-xs text-slate-600 mt-1">
                Are you sure you want to delete invoice <strong className="font-mono text-slate-900">{formatInvoiceNumber(deleteConfirmInv.invoiceNumber)}</strong>?
              </p>
              <div className="mt-2.5 p-2.5 bg-slate-50 rounded-lg border border-slate-200 text-[11px] text-slate-600 space-y-1">
                <div>Buyer: <strong className="text-slate-800">{deleteConfirmInv.buyerSnapshot?.companyName || '—'}</strong></div>
                <div>Amount: <strong className="font-mono text-slate-900">{formatINR(deleteConfirmInv.grandTotal)}</strong></div>
                <div>Date: <strong className="font-mono text-slate-800">{formatDate(deleteConfirmInv.invoiceDate)}</strong></div>
              </div>
              <p className="text-[11px] text-rose-600 mt-2">
                This action is permanent and cannot be undone.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setDeleteConfirmInv(null)}
                disabled={deleting}
                className="px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 rounded-lg border border-slate-300 transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteInvoice}
                disabled={deleting}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-lg shadow-xs transition active:scale-95 disabled:opacity-50"
              >
                {deleting && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                <span>Confirm Delete</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}

