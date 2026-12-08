import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  FileSpreadsheet,
  FileText,
  Download,
  ChevronDown,
  Search,
  Building2,
  Check,
  IndianRupee,
  CheckCircle2,
  Clock,
  Eye,
  RefreshCw,
  User,
  Users,
  X
} from 'lucide-react';
import { api } from '../services/api';
import { useSettings } from '../context/SettingsContext';
import { useToast } from '../context/ToastContext';
import { formatINR, formatDate, formatInvoiceNumber } from '../utils/formatters';
import { isDateInRange, formatDateRangeLabel } from '../utils/dateFilters';
import DateRangeFilter from '../components/common/DateRangeFilter';
import InvoiceStatusBadge from '../components/invoice/InvoiceStatusBadge';
import CompanyStatementSection from '../components/statement/CompanyStatementSection';
import {
  isInvoiceForCustomer,
  getInvoicePendingBalance,
  getInvoiceTestedDatesText,
  computeClientStatementSummary,
  exportClientStatementToExcel,
  exportClientStatementToPDF
} from '../utils/statementExport';

export default function StatementPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const { settings } = useSettings();

  // Toggle between 'client' and 'individual'
  const [activeTab, setActiveTab] = useState('client');

  // Core data
  const [customers, setCustomers] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);

  // Selected client & searchable dropdown state
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [isClientDropdownOpen, setIsClientDropdownOpen] = useState(false);
  const [clientSearchQuery, setClientSearchQuery] = useState('');
  const clientDropdownRef = useRef(null);
  const clientSearchInputRef = useRef(null);

  // Date range state
  const [dateFilter, setDateFilter] = useState({
    preset: 'all',
    startDate: '',
    endDate: ''
  });

  // Download dropdown state
  const [isDownloadOpen, setIsDownloadOpen] = useState(false);
  const [downloadingFormat, setDownloadingFormat] = useState(null);
  const downloadDropdownRef = useRef(null);

  const fetchData = async () => {
    try {
      setLoading(true);
      const [custRes, invRes] = await Promise.all([
        api.getCustomers(),
        api.getInvoices()
      ]);

      const loadedCustomers = custRes?.success && Array.isArray(custRes.data) ? custRes.data : [];
      const loadedInvoices = invRes?.success && Array.isArray(invRes.data) ? invRes.data : [];

      setCustomers(loadedCustomers);
      setInvoices(loadedInvoices);

      // Default to one client automatically (prefer a client with invoices, else first customer)
      setSelectedCustomerId((prevId) => {
        if (prevId && loadedCustomers.some(c => (c._id || c.customerId) === prevId)) {
          return prevId;
        }
        if (loadedCustomers.length === 0) return '';
        const customerWithInvoices = loadedCustomers.find(c =>
          loadedInvoices.some(inv => isInvoiceForCustomer(inv, c))
        );
        const chosen = customerWithInvoices || loadedCustomers[0];
        return chosen._id || chosen.customerId || '';
      });
    } catch (e) {
      toast.error('Failed to load statement data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  // Close dropdowns on outside click / Escape
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (clientDropdownRef.current && !clientDropdownRef.current.contains(e.target)) {
        setIsClientDropdownOpen(false);
      }
      if (downloadDropdownRef.current && !downloadDropdownRef.current.contains(e.target)) {
        setIsDownloadOpen(false);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setIsClientDropdownOpen(false);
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

  // Auto-focus search input when opening customer dropdown
  useEffect(() => {
    if (isClientDropdownOpen) {
      setTimeout(() => {
        clientSearchInputRef.current?.focus();
      }, 20);
    } else {
      setClientSearchQuery('');
    }
  }, [isClientDropdownOpen]);

  const selectedCustomer = useMemo(() => {
    if (!selectedCustomerId) return null;
    return customers.find(c => (c._id || c.customerId) === selectedCustomerId) || null;
  }, [customers, selectedCustomerId]);

  // All customers filtered by search query in dropdown
  const filteredCustomersForDropdown = useMemo(() => {
    const q = clientSearchQuery.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter((c) => {
      return (
        c.companyName?.toLowerCase().includes(q) ||
        c.customerId?.toLowerCase().includes(q) ||
        c.gstin?.toLowerCase().includes(q) ||
        c.contactPerson?.toLowerCase().includes(q) ||
        c.phone?.toLowerCase().includes(q) ||
        c.billingAddress?.city?.toLowerCase().includes(q)
      );
    });
  }, [customers, clientSearchQuery]);

  // Invoices for selected client within selected date range, sorted chronologically (newest first)
  const clientPeriodInvoices = useMemo(() => {
    if (!selectedCustomer) return [];
    const list = invoices.filter((inv) => {
      if (!isInvoiceForCustomer(inv, selectedCustomer)) return false;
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
  }, [invoices, selectedCustomer, dateFilter]);

  const summary = useMemo(() => {
    return computeClientStatementSummary(clientPeriodInvoices);
  }, [clientPeriodInvoices]);

  const periodLabel = useMemo(() => {
    return formatDateRangeLabel(dateFilter.startDate, dateFilter.endDate);
  }, [dateFilter]);

  const handleDownload = async (format) => {
    if (!selectedCustomer) {
      toast.error('Please select a client first');
      return;
    }
    setIsDownloadOpen(false);
    try {
      setDownloadingFormat(format);
      if (format === 'excel') {
        exportClientStatementToExcel({
          customer: selectedCustomer,
          invoices: clientPeriodInvoices,
          summary,
          periodLabel,
          startDate: dateFilter.startDate,
          endDate: dateFilter.endDate,
          settings
        });
        toast.success('Excel statement downloaded');
      } else if (format === 'pdf') {
        toast.info('Generating PDF statement...');
        await exportClientStatementToPDF({
          customer: selectedCustomer,
          invoices: clientPeriodInvoices,
          summary,
          periodLabel,
          startDate: dateFilter.startDate,
          endDate: dateFilter.endDate,
          settings
        });
        toast.success('PDF statement downloaded');
      }
    } catch (e) {
      console.error('Statement download failed:', e);
      toast.error(`Failed to generate ${format.toUpperCase()} statement`);
    } finally {
      setDownloadingFormat(null);
    }
  };

  return (
    <div className="space-y-5 animate-fade-in">
      {/* Page Header & View Toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">Statement</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            View and download client billing statements by period
          </p>
        </div>

        {/* Toggle Button: Client Statement vs Company Statement */}
        <div className="inline-flex items-center p-1 bg-slate-200/70 border border-slate-300/80 rounded-xl shadow-2xs self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setActiveTab('client')}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
              activeTab === 'client'
                ? 'bg-white text-sky-700 shadow-xs border border-slate-200/80'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Client Statement</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('company')}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
              activeTab === 'company'
                ? 'bg-white text-sky-700 shadow-xs border border-slate-200/80'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            <span>Company Statement</span>
          </button>
        </div>
      </div>

      {/* Company Statement Tab */}
      {activeTab === 'company' ? (
        <CompanyStatementSection
          customers={customers}
          invoices={invoices}
          loading={loading}
          settings={settings}
          onRefresh={fetchData}
        />
      ) : (
        /* Client Statement Tab */
        <div className="space-y-5">
          {/* Controls Bar: Client Searchable Dropdown + Date Range Filter + Download Dropdown */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-4 space-y-3.5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              {/* Searchable Client Dropdown */}
              <div className="relative flex-1 max-w-md" ref={clientDropdownRef}>
                <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                  Select Client / Customer
                </label>
                <button
                  type="button"
                  onClick={() => setIsClientDropdownOpen(!isClientDropdownOpen)}
                  className="w-full flex items-center justify-between gap-2 px-3.5 py-2 bg-white border border-slate-300 hover:border-sky-400 rounded-lg text-left text-xs transition focus:outline-none focus:ring-2 focus:ring-sky-500/20 cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-7 h-7 rounded-md bg-sky-50 border border-sky-200 text-sky-700 flex items-center justify-center shrink-0">
                      <Building2 className="w-4 h-4" />
                    </div>
                    {selectedCustomer ? (
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 truncate">
                          {selectedCustomer.companyName}
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono truncate">
                          {selectedCustomer.customerId || '—'}
                          {selectedCustomer.gstin ? ` • ${selectedCustomer.gstin}` : ''}
                          {selectedCustomer.billingAddress?.city ? ` • ${selectedCustomer.billingAddress.city}` : ''}
                        </div>
                      </div>
                    ) : (
                      <span className="text-slate-400 font-medium">
                        {loading ? 'Loading clients...' : 'Select a client'}
                      </span>
                    )}
                  </div>
                  <ChevronDown className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${isClientDropdownOpen ? 'rotate-180' : ''}`} />
                </button>

                {/* Dropdown Panel with Search */}
                {isClientDropdownOpen && (
                  <div className="absolute left-0 right-0 mt-1.5 bg-white rounded-xl border border-slate-200 shadow-2xl z-40 overflow-hidden animate-fade-in">
                    {/* Search Input */}
                    <div className="p-2.5 border-b border-slate-100 bg-slate-50/70">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                          ref={clientSearchInputRef}
                          type="text"
                          value={clientSearchQuery}
                          onChange={(e) => setClientSearchQuery(e.target.value)}
                          placeholder="Search client by name, ID, GSTIN, city..."
                          className="w-full pl-8 pr-7 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500"
                        />
                        {clientSearchQuery && (
                          <button
                            type="button"
                            onClick={() => setClientSearchQuery('')}
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <div className="mt-1 px-0.5 text-[10px] text-slate-400 font-medium">
                        Showing {filteredCustomersForDropdown.length} of {customers.length} customers
                      </div>
                    </div>

                    {/* All Customers List */}
                    <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                      {filteredCustomersForDropdown.length === 0 ? (
                        <div className="py-6 text-center text-xs text-slate-400">
                          No matching client found
                        </div>
                      ) : (
                        filteredCustomersForDropdown.map((cust) => {
                          const cid = cust._id || cust.customerId;
                          const isSelected = cid === selectedCustomerId;
                          return (
                            <button
                              key={cid}
                              type="button"
                              onClick={() => {
                                setSelectedCustomerId(cid);
                                setIsClientDropdownOpen(false);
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
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-mono text-[10px] font-semibold">
                                  {cust.stats?.totalInvoices ?? 0} inv
                                </span>
                                {isSelected && <Check className="w-4 h-4 text-sky-600" />}
                              </div>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Action Buttons: Refresh + Download Dropdown (Excel & PDF) */}
              <div className="flex items-center gap-2.5 self-start lg:self-end">
                <button
                  type="button"
                  onClick={fetchData}
                  className="p-2 text-slate-500 hover:text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg shadow-2xs transition cursor-pointer"
                  title="Refresh Statement Data"
                >
                  <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-sky-600' : ''}`} />
                </button>

                <div className="relative" ref={downloadDropdownRef}>
                  <button
                    type="button"
                    disabled={!selectedCustomer || Boolean(downloadingFormat)}
                    onClick={() => setIsDownloadOpen(!isDownloadOpen)}
                    className="flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold rounded-lg shadow-sm transition active:scale-[0.98] cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>
                      {downloadingFormat ? `Downloading ${downloadingFormat.toUpperCase()}...` : 'Download'}
                    </span>
                    <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isDownloadOpen ? 'rotate-180' : ''}`} />
                  </button>

                  {isDownloadOpen && (
                    <div className="absolute right-0 mt-1.5 w-48 bg-white rounded-xl border border-slate-200 shadow-xl py-1.5 z-40 animate-fade-in">
                      <button
                        type="button"
                        onClick={() => handleDownload('excel')}
                        className="w-full px-3.5 py-2.5 text-left text-xs font-semibold text-slate-700 hover:bg-emerald-50 hover:text-emerald-800 flex items-center gap-2.5 transition cursor-pointer"
                      >
                        <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />
                        <div>
                          <div>Excel (.xlsx)</div>
                          <div className="text-[10px] font-normal text-slate-400">Summary & all invoices</div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownload('pdf')}
                        className="w-full px-3.5 py-2.5 text-left text-xs font-semibold text-slate-700 hover:bg-rose-50 hover:text-rose-800 flex items-center gap-2.5 transition cursor-pointer"
                      >
                        <FileText className="w-4 h-4 text-rose-600 shrink-0" />
                        <div>
                          <div>PDF (.pdf)</div>
                          <div className="text-[10px] font-normal text-slate-400">Printable statement</div>
                        </div>
                      </button>
                    </div>
                  )}
                </div>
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

              {selectedCustomer && (
                <div className="text-xs text-slate-500 flex items-center gap-2">
                  <span className="font-semibold text-slate-400 text-[11px] uppercase">Showing:</span>
                  <span className="px-2.5 py-1 rounded-md bg-slate-50 border border-slate-200 font-mono font-bold text-slate-700">
                    {clientPeriodInvoices.length} {clientPeriodInvoices.length === 1 ? 'Invoice' : 'Invoices'}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* 3 Summary Cards: Total Invoice, Amount Paid, Amount Pending */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {/* Total Invoice */}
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

            {/* Amount Paid */}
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

            {/* Amount Pending */}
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

          {/* Client Profile Strip */}
          {selectedCustomer && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                <div>
                  <span className="text-slate-400 font-semibold">Client: </span>
                  <span className="font-bold text-slate-900">{selectedCustomer.companyName}</span>
                </div>
                {selectedCustomer.gstin && (
                  <div>
                    <span className="text-slate-400 font-semibold">GSTIN: </span>
                    <span className="font-mono font-bold text-slate-700">{selectedCustomer.gstin}</span>
                  </div>
                )}
                {selectedCustomer.contactPerson && (
                  <div>
                    <span className="text-slate-400 font-semibold">Contact: </span>
                    <span className="font-medium text-slate-700">
                      {selectedCustomer.contactPerson}
                      {selectedCustomer.phone ? ` (${selectedCustomer.phone})` : ''}
                    </span>
                  </div>
                )}
                {(selectedCustomer.billingAddress?.city || selectedCustomer.billingAddress?.state) && (
                  <div>
                    <span className="text-slate-400 font-semibold">Location: </span>
                    <span className="font-medium text-slate-700">
                      {[selectedCustomer.billingAddress?.city, selectedCustomer.billingAddress?.state].filter(Boolean).join(', ')}
                    </span>
                  </div>
                )}
              </div>
              <div className="font-mono text-[11px] font-semibold text-slate-500">
                Terms: {selectedCustomer.paymentTerms || '30 Days Net'}
              </div>
            </div>
          )}

          {/* Invoices Table with All Details */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
            {loading ? (
              <div className="p-12 text-center space-y-2">
                <div className="w-8 h-8 border-4 border-sky-600 border-t-transparent rounded-full animate-spin mx-auto" />
                <p className="text-xs text-slate-500 font-medium">Loading client invoices...</p>
              </div>
            ) : !selectedCustomer ? (
              <div className="p-12 text-center text-xs text-slate-500">
                No customers available. Add a customer first to view their statement.
              </div>
            ) : clientPeriodInvoices.length === 0 ? (
              <div className="p-12 text-center space-y-2">
                <FileText className="w-9 h-9 text-slate-300 mx-auto" />
                <p className="text-sm font-bold text-slate-700">No invoices found for this period</p>
                <p className="text-xs text-slate-400">
                  {selectedCustomer.companyName} has no invoices matching <span className="font-semibold">{periodLabel}</span>.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50/90 border-b border-slate-200 text-slate-600 font-bold uppercase text-[10px] tracking-wider">
                      <th className="py-3 px-3 text-center w-10">Sl.</th>
                      <th className="py-3 px-3 min-w-[145px]">Invoice No & Dates</th>
                      <th className="py-3 px-3 min-w-[140px]">References</th>
                      <th className="py-3 px-4 min-w-[270px]">Services & Line Items</th>
                      <th className="py-3 px-3 text-right min-w-[130px]">Taxable & Tax</th>
                      <th className="py-3 px-3 text-right min-w-[105px]">Grand Total</th>
                      <th className="py-3 px-3 text-right min-w-[135px]">Amount Paid</th>
                      <th className="py-3 px-3 text-right min-w-[105px]">Pending</th>
                      <th className="py-3 px-3 text-center w-20">Status</th>
                      <th className="py-3 px-3 text-center w-14">View</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {clientPeriodInvoices.map((inv, idx) => {
                      const pending = getInvoicePendingBalance(inv);
                      const totalTax = Number(inv.totalTax) || ((Number(inv.cgstAmount) || 0) + (Number(inv.sgstAmount) || 0) + (Number(inv.igstAmount) || 0));
                      const isCancelled = inv.status === 'Cancelled';

                      return (
                        <tr
                          key={inv._id || inv.invoiceNumber || idx}
                          className={`hover:bg-slate-50/80 transition align-top ${isCancelled ? 'opacity-60' : ''}`}
                        >
                          {/* Sl No */}
                          <td className="py-3 px-3 text-center font-mono text-slate-500 font-semibold">
                            {idx + 1}
                          </td>

                          {/* Invoice No & Dates */}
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

                          {/* References */}
                          <td className="py-3 px-3 text-[11px] text-slate-600 space-y-0.5">
                            {inv.metadata?.buyerOrderNo && (
                              <div>
                                <span className="text-slate-400">PO: </span>
                                <span className="font-medium text-slate-800">{inv.metadata.buyerOrderNo}</span>
                              </div>
                            )}
                            {inv.metadata?.testReportRef && (
                              <div>
                                <span className="text-slate-400">Report: </span>
                                <span className="font-medium text-slate-800">{inv.metadata.testReportRef}</span>
                              </div>
                            )}
                            {(inv.metadata?.despatchedThrough || inv.metadata?.destination) && (
                              <div className="text-[10px] text-slate-500">
                                {[inv.metadata.despatchedThrough, inv.metadata.destination].filter(Boolean).join(' • ')}
                              </div>
                            )}
                            {!inv.metadata?.buyerOrderNo && !inv.metadata?.testReportRef && !inv.metadata?.despatchedThrough && !inv.metadata?.destination && (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>

                          {/* Services & Line Items */}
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

                          {/* Taxable & Tax Breakdown */}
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

                          {/* Grand Total */}
                          <td className="py-3 px-3 text-right font-mono font-bold text-slate-900">
                            {formatINR(inv.grandTotal || 0)}
                            {Number(inv.roundOff || 0) !== 0 && (
                              <div className="text-[10px] font-normal text-slate-400">
                                R/O: {Number(inv.roundOff).toFixed(2)}
                              </div>
                            )}
                          </td>

                          {/* Amount Paid + Payment History */}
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

                          {/* Pending */}
                          <td className={`py-3 px-3 text-right font-mono font-bold ${pending > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                            {formatINR(pending)}
                          </td>

                          {/* Status */}
                          <td className="py-3 px-3 text-center">
                            <InvoiceStatusBadge status={inv.status} />
                          </td>

                          {/* View Invoice */}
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

                  {/* Totals Footer */}
                  <tfoot>
                    <tr className="bg-slate-50 border-t-2 border-slate-200 font-bold text-slate-900 font-mono text-xs">
                      <td colSpan={4} className="py-3 px-4 text-right font-sans uppercase text-[11px] tracking-wider text-slate-600">
                        Period Total ({summary.activeInvoicesCount} Active {summary.activeInvoicesCount === 1 ? 'Invoice' : 'Invoices'}):
                      </td>
                      <td className="py-3 px-3 text-right">
                        <div>{formatINR(summary.taxableTotal)}</div>
                        <div className="text-[10px] font-medium text-slate-500">Tax: {formatINR(summary.totalTax)}</div>
                      </td>
                      <td className="py-3 px-3 text-right text-slate-900">
                        {formatINR(summary.totalInvoiceAmount)}
                      </td>
                      <td className="py-3 px-3 text-right text-emerald-700">
                        {formatINR(summary.amountPaid)}
                      </td>
                      <td className={`py-3 px-3 text-right ${summary.amountPending > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                        {formatINR(summary.amountPending)}
                      </td>
                      <td colSpan={2} />
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
