import React, { useState, useMemo, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Search,
  Building2,
  ChevronDown,
  Check,
  Download,
  FileSpreadsheet,
  FileText,
  RefreshCw,
  CheckCircle2,
  Clock,
  Eye,
  X
} from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { formatINR, formatDate, formatInvoiceNumber } from '../../utils/formatters';
import { isDateInRange, formatDateRangeLabel } from '../../utils/dateFilters';
import DateRangeFilter from '../common/DateRangeFilter';
import InvoiceStatusBadge from '../invoice/InvoiceStatusBadge';
import {
  isInvoiceForCustomer,
  getInvoicePendingBalance,
  getInvoiceTestedDatesText,
  computeClientStatementSummary,
  exportCompanyStatementToExcel,
  exportCompanyStatementToPDF
} from '../../utils/statementExport';
import { exportAllOriginalInvoicesToPDF } from '../../utils/allInvoicesPdf';

export default function CompanyStatementSection({
  customers = [],
  invoices = [],
  loading = false,
  settings = null,
  onRefresh
}) {
  const navigate = useNavigate();
  const toast = useToast();

  // Filters: Search Bar + Customer Dropdown ('ALL' default) + Date Range
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState('ALL');
  const [isCustomerDropdownOpen, setIsCustomerDropdownOpen] = useState(false);
  const [customerSearch, setCustomerSearch] = useState('');
  const customerDropdownRef = useRef(null);
  const customerSearchInputRef = useRef(null);

  const [dateFilter, setDateFilter] = useState({
    preset: 'all',
    startDate: '',
    endDate: ''
  });

  // Download states: Filtered Download dropdown vs Download All Original Invoices button
  const [isDownloadOpen, setIsDownloadOpen] = useState(false);
  const [downloadingKey, setDownloadingKey] = useState(null);
  const [allProgress, setAllProgress] = useState(null);
  const downloadRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (customerDropdownRef.current && !customerDropdownRef.current.contains(e.target)) {
        setIsCustomerDropdownOpen(false);
      }
      if (downloadRef.current && !downloadRef.current.contains(e.target)) {
        setIsDownloadOpen(false);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setIsCustomerDropdownOpen(false);
        setIsDownloadOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  useEffect(() => {
    if (isCustomerDropdownOpen) {
      setTimeout(() => customerSearchInputRef.current?.focus(), 20);
    } else {
      setCustomerSearch('');
    }
  }, [isCustomerDropdownOpen]);

  const selectedCustomer = useMemo(() => {
    if (selectedCustomerId === 'ALL') return null;
    return customers.find(c => (c._id || c.customerId) === selectedCustomerId) || null;
  }, [customers, selectedCustomerId]);

  const filteredDropdownCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter((c) => (
      c.companyName?.toLowerCase().includes(q) ||
      c.customerId?.toLowerCase().includes(q) ||
      c.gstin?.toLowerCase().includes(q) ||
      c.contactPerson?.toLowerCase().includes(q) ||
      c.phone?.toLowerCase().includes(q) ||
      c.billingAddress?.city?.toLowerCase().includes(q)
    ));
  }, [customers, customerSearch]);

  // All invoices within the selected date range (used for "Download All Invoices")
  const periodAllInvoices = useMemo(() => {
    const list = invoices.filter((inv) => {
      if (dateFilter.startDate || dateFilter.endDate) {
        return isDateInRange(inv.invoiceDate || inv.createdAt, dateFilter.startDate, dateFilter.endDate);
      }
      return true;
    });
    return list.sort((a, b) => {
      const timeA = new Date(a.invoiceDate || a.createdAt || 0).getTime();
      const timeB = new Date(b.invoiceDate || b.createdAt || 0).getTime();
      if (timeB !== timeA) return timeB - timeA;
      return String(b.invoiceNumber || '').localeCompare(String(a.invoiceNumber || ''), undefined, { numeric: true });
    });
  }, [invoices, dateFilter]);

  // Filtered invoices (Date Range + Customer Dropdown + Search Bar)
  const filteredInvoices = useMemo(() => {
    return periodAllInvoices.filter((inv) => {
      if (selectedCustomer && !isInvoiceForCustomer(inv, selectedCustomer)) {
        return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const invNo = String(inv.invoiceNumber || '').toLowerCase();
        const formattedInvNo = formatInvoiceNumber(inv.invoiceNumber).toLowerCase();
        const buyerName = String(inv.buyerSnapshot?.companyName || inv.customer?.companyName || '').toLowerCase();
        const buyerGstin = String(inv.buyerSnapshot?.gstin || '').toLowerCase();
        const poRef = String(inv.metadata?.buyerOrderNo || '').toLowerCase();
        const reportRef = String(inv.metadata?.testReportRef || '').toLowerCase();
        const itemsText = Array.isArray(inv.items)
          ? inv.items.map(it => `${it.description || ''} ${it.notes || it.remarks || ''} ${getInvoiceTestedDatesText(it)}`).join(' ').toLowerCase()
          : '';

        const matched =
          invNo.includes(q) ||
          formattedInvNo.includes(q) ||
          buyerName.includes(q) ||
          buyerGstin.includes(q) ||
          poRef.includes(q) ||
          reportRef.includes(q) ||
          itemsText.includes(q);

        if (!matched) return false;
      }

      return true;
    });
  }, [periodAllInvoices, selectedCustomer, searchQuery]);

  const summary = useMemo(() => computeClientStatementSummary(filteredInvoices), [filteredInvoices]);
  const periodLabel = useMemo(() => formatDateRangeLabel(dateFilter.startDate, dateFilter.endDate), [dateFilter]);

  const handleExport = async (format) => {
    const filterLabel = [
      selectedCustomer ? selectedCustomer.companyName : 'All Customers',
      searchQuery.trim() ? `Search: "${searchQuery.trim()}"` : ''
    ].filter(Boolean).join(' • ');

    setIsDownloadOpen(false);

    try {
      setDownloadingKey(`filtered-${format}`);
      const options = {
        title: 'COMPANY STATEMENT',
        filterLabel,
        filenamePrefix: `Company_Statement_${selectedCustomer ? selectedCustomer.companyName : 'All'}`,
        invoices: filteredInvoices,
        summary,
        periodLabel,
        startDate: dateFilter.startDate,
        endDate: dateFilter.endDate,
        settings
      };

      if (format === 'excel') {
        exportCompanyStatementToExcel(options);
        toast.success('Company statement Excel downloaded');
      } else {
        toast.info('Generating PDF statement...');
        await exportCompanyStatementToPDF(options);
        toast.success('Company statement PDF downloaded');
      }
    } catch (e) {
      console.error('Company statement export failed:', e);
      toast.error(`Failed to generate ${format.toUpperCase()} statement`);
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleDownloadAllOriginalInvoices = async () => {
    if (periodAllInvoices.length === 0) {
      toast.error('No invoices found for the selected period');
      return;
    }

    setIsDownloadOpen(false);
    try {
      setDownloadingKey('all-original');
      setAllProgress({ current: 0, total: periodAllInvoices.length });
      toast.info(`Rendering ${periodAllInvoices.length} original ${periodAllInvoices.length === 1 ? 'invoice' : 'invoices'}...`);

      await exportAllOriginalInvoicesToPDF({
        invoices: periodAllInvoices,
        periodLabel,
        onProgress: (current, total) => setAllProgress({ current, total })
      });

      toast.success(`Downloaded ${periodAllInvoices.length} original ${periodAllInvoices.length === 1 ? 'invoice' : 'invoices'}`);
    } catch (e) {
      console.error('Bulk original invoice download failed:', e);
      toast.error('Failed to download all original invoices');
    } finally {
      setDownloadingKey(null);
      setAllProgress(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Controls Bar: Search Bar + Customer Dropdown + Date Range Filter + 2 Download Dropdowns */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-4 space-y-3.5">
        <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-3">
          {/* Search + Customer Dropdown */}
          <div className="flex flex-col md:flex-row md:items-end gap-3 flex-1">
            {/* Search Bar */}
            <div className="flex-1 min-w-[220px]">
              <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                Search Invoices
              </label>
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search customer, invoice no, GSTIN, service..."
                  className="w-full pl-9 pr-8 py-2 bg-slate-50/70 border border-slate-300 rounded-lg text-xs font-medium text-slate-800 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 transition"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    title="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Searchable Customer Dropdown */}
            <div className="relative flex-1 max-w-md" ref={customerDropdownRef}>
              <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                Customer Filter
              </label>
              <button
                type="button"
                onClick={() => setIsCustomerDropdownOpen(!isCustomerDropdownOpen)}
                className="w-full flex items-center justify-between gap-2 px-3 py-2 bg-white border border-slate-300 hover:border-sky-400 rounded-lg text-left text-xs transition focus:outline-none focus:ring-2 focus:ring-sky-500/20 cursor-pointer"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Building2 className="w-4 h-4 text-sky-600 shrink-0" />
                  <span className="font-bold text-slate-900 truncate">
                    {selectedCustomer ? selectedCustomer.companyName : 'All Customers'}
                  </span>
                </div>
                <ChevronDown className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${isCustomerDropdownOpen ? 'rotate-180' : ''}`} />
              </button>

              {isCustomerDropdownOpen && (
                <div className="absolute left-0 right-0 mt-1.5 bg-white rounded-xl border border-slate-200 shadow-2xl z-40 overflow-hidden animate-fade-in">
                  <div className="p-2.5 border-b border-slate-100 bg-slate-50/70">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        ref={customerSearchInputRef}
                        type="text"
                        value={customerSearch}
                        onChange={(e) => setCustomerSearch(e.target.value)}
                        placeholder="Search customer by name, ID, GSTIN, city..."
                        className="w-full pl-8 pr-7 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500"
                      />
                      {customerSearch && (
                        <button
                          type="button"
                          onClick={() => setCustomerSearch('')}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                    {/* All Customers Option */}
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCustomerId('ALL');
                        setIsCustomerDropdownOpen(false);
                      }}
                      className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                        selectedCustomerId === 'ALL' ? 'bg-sky-50/90' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div>
                        <div className={`text-xs ${selectedCustomerId === 'ALL' ? 'font-bold text-sky-900' : 'font-semibold text-slate-800'}`}>
                          All Customers
                        </div>
                        <div className="text-[10px] text-slate-500">Show invoices across all companies</div>
                      </div>
                      {selectedCustomerId === 'ALL' && <Check className="w-4 h-4 text-sky-600" />}
                    </button>

                    {filteredDropdownCustomers.length === 0 ? (
                      <div className="py-6 text-center text-xs text-slate-400">No matching customer found</div>
                    ) : (
                      filteredDropdownCustomers.map((cust) => {
                        const cid = cust._id || cust.customerId;
                        const isSelected = cid === selectedCustomerId;
                        return (
                          <button
                            key={cid}
                            type="button"
                            onClick={() => {
                              setSelectedCustomerId(cid);
                              setIsCustomerDropdownOpen(false);
                            }}
                            className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                              isSelected ? 'bg-sky-50/90' : 'hover:bg-slate-50'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className={`text-xs truncate ${isSelected ? 'font-bold text-sky-900' : 'font-semibold text-slate-800'}`}>
                                {cust.companyName}
                              </div>
                              <div className="text-[10px] text-slate-500 font-mono truncate mt-0.5">
                                {cust.customerId || '—'}
                                {cust.gstin ? ` • ${cust.gstin}` : ''}
                                {cust.billingAddress?.city ? ` • ${cust.billingAddress.city}` : ''}
                              </div>
                            </div>
                            {isSelected && <Check className="w-4 h-4 text-sky-600 shrink-0" />}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Action Buttons: Refresh + Filtered Download Dropdown + Download All Invoices Dropdown */}
          <div className="flex flex-wrap items-center gap-2">
            {onRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                className="p-2 text-slate-500 hover:text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg shadow-2xs transition cursor-pointer"
                title="Refresh Data"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-sky-600' : ''}`} />
              </button>
            )}

            {/* Download Filtered Statement (Excel / PDF) */}
            <div className="relative" ref={downloadRef}>
              <button
                type="button"
                disabled={Boolean(downloadingKey)}
                onClick={() => setIsDownloadOpen(!isDownloadOpen)}
                className="flex items-center gap-2 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold rounded-lg shadow-sm transition active:scale-[0.98] cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>
                  {downloadingKey?.startsWith('filtered-')
                    ? `Downloading ${downloadingKey.split('-')[1].toUpperCase()}...`
                    : 'Download'}
                </span>
                <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isDownloadOpen ? 'rotate-180' : ''}`} />
              </button>

              {isDownloadOpen && (
                <div className="absolute right-0 mt-1.5 w-52 bg-white rounded-xl border border-slate-200 shadow-xl py-1.5 z-40 animate-fade-in">
                  <button
                    type="button"
                    onClick={() => handleExport('excel')}
                    className="w-full px-3.5 py-2.5 text-left text-xs font-semibold text-slate-700 hover:bg-emerald-50 hover:text-emerald-800 flex items-center gap-2.5 transition cursor-pointer"
                  >
                    <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />
                    <div>
                      <div>Excel (.xlsx)</div>
                      <div className="text-[10px] font-normal text-slate-400">Filtered statement</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExport('pdf')}
                    className="w-full px-3.5 py-2.5 text-left text-xs font-semibold text-slate-700 hover:bg-rose-50 hover:text-rose-800 flex items-center gap-2.5 transition cursor-pointer"
                  >
                    <FileText className="w-4 h-4 text-rose-600 shrink-0" />
                    <div>
                      <div>PDF (.pdf)</div>
                      <div className="text-[10px] font-normal text-slate-400">Filtered statement</div>
                    </div>
                  </button>
                </div>
              )}
            </div>

            {/* Download All Original Invoices for Selected Period */}
            <button
              type="button"
              disabled={Boolean(downloadingKey) || periodAllInvoices.length === 0}
              onClick={handleDownloadAllOriginalInvoices}
              className="flex items-center gap-2 px-3.5 py-2 bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-bold rounded-lg shadow-sm transition active:scale-[0.98] cursor-pointer"
              title="Download all original invoices for the selected period"
            >
              <Download className="w-4 h-4" />
              <span>
                {downloadingKey === 'all-original' && allProgress
                  ? `Downloading (${allProgress.current}/${allProgress.total})...`
                  : 'Download All Invoices'}
              </span>
            </button>
          </div>
        </div>

        {/* Date Range Filter Row */}
        <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <DateRangeFilter
            preset={dateFilter.preset}
            startDate={dateFilter.startDate}
            endDate={dateFilter.endDate}
            onChange={setDateFilter}
          />

          <div className="text-xs text-slate-500 flex items-center gap-2">
            <span className="font-semibold text-slate-400 text-[11px] uppercase">Showing:</span>
            <span className="px-2.5 py-1 rounded-md bg-slate-50 border border-slate-200 font-mono font-bold text-slate-700">
              {filteredInvoices.length} {filteredInvoices.length === 1 ? 'Invoice' : 'Invoices'}
            </span>
          </div>
        </div>
      </div>

      {/* 3 Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              Total Invoice
            </span>
            <div className="text-2xl font-black font-mono text-slate-900 mt-1">
              {summary.totalInvoicesCount}
            </div>
            <span className="text-[11px] font-semibold text-sky-700 mt-1 inline-block">
              {summary.totalInvoicesCount === 1 ? 'Invoice' : 'Invoices'} in {periodLabel} • {formatINR(summary.totalInvoiceAmount)}
            </span>
          </div>
          <div className="p-3 rounded-xl bg-sky-50 border border-sky-100 text-sky-700">
            <FileText className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              Amount Paid
            </span>
            <div className="text-2xl font-black font-mono text-emerald-700 mt-1">
              {formatINR(summary.amountPaid)}
            </div>
            <span className="text-[11px] font-medium text-slate-400 mt-1 inline-block">
              Received for selected period
            </span>
          </div>
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-100 text-emerald-600">
            <CheckCircle2 className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              Amount Pending
            </span>
            <div className={`text-2xl font-black font-mono mt-1 ${summary.amountPending > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
              {formatINR(summary.amountPending)}
            </div>
            <span className="text-[11px] font-medium text-slate-400 mt-1 inline-block">
              {summary.amountPending > 0 ? 'Outstanding balance' : 'All settled for period'}
            </span>
          </div>
          <div className={`p-3 rounded-xl border ${summary.amountPending > 0 ? 'bg-amber-50 border-amber-100 text-amber-600' : 'bg-emerald-50 border-emerald-100 text-emerald-600'}`}>
            <Clock className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Invoices Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        {loading ? (
          <div className="p-12 text-center space-y-2">
            <div className="w-8 h-8 border-4 border-sky-600 border-t-transparent rounded-full animate-spin mx-auto" />
            <p className="text-xs text-slate-500 font-medium">Loading invoices...</p>
          </div>
        ) : filteredInvoices.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <FileText className="w-9 h-9 text-slate-300 mx-auto" />
            <p className="text-sm font-bold text-slate-700">No invoices found</p>
            <p className="text-xs text-slate-400">
              No invoices match your selected filters ({periodLabel}).
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50/90 border-b border-slate-200 text-slate-600 font-bold uppercase text-[10px] tracking-wider">
                  <th className="py-3 px-3 text-center w-10">Sl.</th>
                  <th className="py-3 px-3 min-w-[140px]">Invoice No & Dates</th>
                  <th className="py-3 px-3 min-w-[180px]">Customer Name</th>
                  <th className="py-3 px-4 min-w-[260px]">Services & Line Items</th>
                  <th className="py-3 px-3 text-right min-w-[125px]">Taxable & Tax</th>
                  <th className="py-3 px-3 text-right min-w-[100px]">Grand Total</th>
                  <th className="py-3 px-3 text-right min-w-[125px]">Amount Paid</th>
                  <th className="py-3 px-3 text-right min-w-[100px]">Pending</th>
                  <th className="py-3 px-3 text-center w-20">Status</th>
                  <th className="py-3 px-3 text-center w-14">View</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredInvoices.map((inv, idx) => {
                  const pending = getInvoicePendingBalance(inv);
                  const totalTax = Number(inv.totalTax) || ((Number(inv.cgstAmount) || 0) + (Number(inv.sgstAmount) || 0) + (Number(inv.igstAmount) || 0));
                  const isCancelled = inv.status === 'Cancelled';

                  return (
                    <tr
                      key={inv._id || inv.invoiceNumber || idx}
                      className={`hover:bg-slate-50/80 transition align-top ${isCancelled ? 'opacity-60' : ''}`}
                    >
                      <td className="py-3 px-3 text-center font-mono text-slate-500 font-semibold">
                        {idx + 1}
                      </td>

                      <td className="py-3 px-3">
                        <button
                          type="button"
                          onClick={() => navigate(`/invoices/${inv._id}`)}
                          className="font-mono font-bold text-sky-700 hover:text-sky-900 hover:underline text-left cursor-pointer"
                        >
                          {formatInvoiceNumber(inv.invoiceNumber)}
                        </button>
                        <div className="text-[11px] text-slate-600 mt-0.5 font-mono">
                          Date: {formatDate(inv.invoiceDate || inv.createdAt)}
                        </div>
                        {inv.dueDate && (
                          <div className="text-[10px] text-slate-400 font-mono">
                            Due: {formatDate(inv.dueDate)}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-3">
                        <div className="font-bold text-slate-900">
                          {inv.buyerSnapshot?.companyName || inv.customer?.companyName || '—'}
                        </div>
                        {inv.buyerSnapshot?.gstin && (
                          <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                            GST: {inv.buyerSnapshot.gstin}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 space-y-1.5">
                        {Array.isArray(inv.items) && inv.items.length > 0 ? (
                          inv.items.map((it, itemIdx) => {
                            const testedDates = getInvoiceTestedDatesText(it);
                            const dayType = it.dayType || it.visitType;
                            const notes = it.notes || it.remarks;
                            return (
                              <div
                                key={itemIdx}
                                className={itemIdx > 0 ? 'pt-1.5 border-t border-dashed border-slate-200' : ''}
                              >
                                <div className="font-bold text-slate-800 text-[11.5px]">
                                  {it.description || 'Service Item'}
                                </div>
                                <div className="text-[10.5px] text-slate-500 font-mono">
                                  Qty {it.quantity || 1} {it.per || 'No.'} × {formatINR(it.rate || 0)} ={' '}
                                  <span className="font-semibold text-slate-700">
                                    {formatINR(it.taxableAmount ?? ((it.quantity || 1) * (it.rate || 0)))}
                                  </span>
                                  {dayType ? ` • (${dayType})` : ''}
                                </div>
                                {testedDates && (
                                  <div className="text-[10.5px] text-sky-700">
                                    Tested on: {testedDates}
                                  </div>
                                )}
                                {notes && (
                                  <div className="text-[10.5px] text-slate-500 italic">
                                    {notes}
                                  </div>
                                )}
                              </div>
                            );
                          })
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>

                      <td className="py-3 px-3 text-right font-mono">
                        <div className="font-semibold text-slate-800">
                          {formatINR(inv.taxableTotal ?? inv.subtotal ?? 0)}
                        </div>
                        <div className="text-[10px] text-slate-500 mt-0.5 space-y-0.5">
                          {!inv.isInterstate ? (
                            <>
                              <div>CGST: {formatINR(inv.cgstAmount || 0)}</div>
                              <div>SGST: {formatINR(inv.sgstAmount || 0)}</div>
                            </>
                          ) : (
                            <div>IGST: {formatINR(inv.igstAmount || 0)}</div>
                          )}
                          <div className="text-slate-400">Tax: {formatINR(totalTax)}</div>
                        </div>
                      </td>

                      <td className="py-3 px-3 text-right font-mono font-bold text-slate-900">
                        {formatINR(inv.grandTotal || 0)}
                      </td>

                      <td className="py-3 px-3 text-right font-mono">
                        <div className="font-bold text-emerald-700">
                          {formatINR(inv.paidAmount || 0)}
                        </div>
                        {Array.isArray(inv.payments) && inv.payments.length > 0 && (
                          <div className="mt-1 space-y-0.5">
                            {inv.payments.map((p, pIdx) => (
                              <div key={pIdx} className="text-[9.5px] text-slate-500">
                                {formatDate(p.paymentDate)} • {p.mode}: {formatINR(p.amount)}
                              </div>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className={`py-3 px-3 text-right font-mono font-bold ${pending > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                        {formatINR(pending)}
                      </td>

                      <td className="py-3 px-3 text-center">
                        <InvoiceStatusBadge status={inv.status} />
                      </td>

                      <td className="py-3 px-3 text-center">
                        <button
                          type="button"
                          onClick={() => navigate(`/invoices/${inv._id}`)}
                          className="p-1.5 text-slate-500 hover:text-sky-700 hover:bg-sky-50 rounded-md transition cursor-pointer"
                          title="Open Invoice"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
