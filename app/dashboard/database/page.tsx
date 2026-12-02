'use client';

import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { crmService } from '../../../lib/services/crmService';
import { Database, DatabaseAnalytics, Company, DatabaseEmail, DatabaseInstitution, EventParticipant, FlaggedIdentity } from '../../../lib/types';
import { Users, Search, Plus, ExternalLink, Building2, Download, Calendar, MoreVertical, ShieldAlert, AlertCircle, Edit2, Trash2, Upload, CheckCircle, Loader2, RefreshCw, ArrowUpDown, ArrowUp, ArrowDown, Mail } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../../lib/context/AuthContext';
import { useRouter, useSearchParams } from 'next/navigation';
import { normalizePhone } from './utils/phoneHelper';
import { findPersonalEmailConflicts } from './utils/emailIdentity';
import { getContactOffice, getContactOrganization } from '../../../lib/utils/companyBranch';
import { checkDatabaseCompleteness, getDatabaseCompletenessTitle } from './utils/validationHelper';
import { getOfficeEmail, getPersonalEmail } from '../events/utils/notesHelper';
import indonesiaCities from './data/indonesia-cities.json';

import { DatabaseDetailModal } from './components/DatabaseDetailModal';
import { CreateDatabaseModal } from './components/CreateDatabaseModal';
import { EditDatabaseModal } from './components/EditDatabaseModal';
import { EmailModal } from './components/EmailModal';
import { TakeoutModal } from './components/TakeoutModal';
import { ExcelImportModal } from './components/ExcelImportModal';
import { DeleteConfirmModal } from './components/DeleteConfirmModal';
import { ExportConfigModal } from './components/ExportConfigModal';
import { DatabaseCharts } from './components/DatabaseCharts';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../components/ui/select';

const SEARCH_DELAY_MS = 300;

const EXPORT_COLUMNS = [
  { key: 'groupName', label: 'Nama Group' },
  { key: 'brandName', label: 'Nama Brand' },
  { key: 'companyName', label: 'Company Name' },
  { key: 'salutation', label: 'Salutation' },
  { key: 'firstName', label: 'First Name' },
  { key: 'lastName', label: 'Last Name' },
  { key: 'position', label: 'Position' },
  { key: 'specialityDivision', label: 'Division' },
  { key: 'jobTitle', label: 'Job Title' },
  { key: 'address', label: 'Address' },
  { key: 'officePhone', label: 'Office Phone' },
  { key: 'mobilePhone', label: 'Mobile Phone' },
  { key: 'companyEmail', label: 'Company Email Address' },
  { key: 'personalEmail', label: 'Personal Email Address' },
  { key: 'industry', label: 'Industry' },
  { key: 'revenueSize', label: 'Company Size (Revenue)' },
  { key: 'employeeSize', label: 'Company Size (Employee)' },
  { key: 'hardware', label: 'Company Hardware' },
  { key: 'linkedin', label: 'Linkedin Link' },
  { key: 'branchName', label: 'Cabang/Kantor' },
  { key: 'city', label: 'City' },
  { key: 'postalCode', label: 'Postal Code' },
  { key: 'website', label: 'Company Website' },
  { key: 'eventHistory', label: 'Event Participation' }
];

const normalizeCityName = (city: string | null | undefined): string => {
  return (city || '')
    .trim()
    .toUpperCase()
    .replace(/^(KABUPATEN|KOTA ADMINISTRASI|KOTA)\s+/i, '')
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

const toTitleCase = (value: string): string => {
  return value.toLowerCase().replace(/\b\w/g, (char) => char.toUpperCase());
};

const CITY_LABELS = new Map(
  (indonesiaCities as Array<{ name: string }>).map((city) => [
    normalizeCityName(city.name),
    toTitleCase(city.name)
  ])
);

export default function DatabasesPage() {
  const { isAdmin, isManager, isUser } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [databases, setDatabases] = useState<Database[]>([]);
  const [databaseSummary, setDatabaseSummary] = useState({ all: 0, clean: 0, dirty: 0 });
  const [destinationCounts, setDestinationCounts] = useState({ company: 0, participant: 0 });
  const destination = searchParams.get('destination') === 'participant' ? 'participant' : 'company';
  const profileParam = searchParams.get('profileId');
  const profileId = profileParam && /^[1-9]\d*$/.test(profileParam) ? Number(profileParam) : NaN;
  const profileRouteKey = profileParam === null ? null : `${destination}:${profileParam}`;
  const urlSearch = searchParams.get('search') || '';
  const previousDestination = useRef(destination);
  const [databaseAnalytics, setDatabaseAnalytics] = useState<DatabaseAnalytics | null>(null);
  const [databaseFilterOptions, setDatabaseFilterOptions] = useState<{
    cities: Array<{ value: string; label: string }>;
    groups: Array<{ id: number; name: string }>;
    companies: Array<{ id: number; name: string }>;
    branches: Array<{ id: number; companyId: number; name: string }>;
    industries: string[];
    positionLevels: string[];
  }>({
    cities: [],
    groups: [],
    companies: [],
    branches: [],
    industries: [],
    positionLevels: []
  });
  const [loading, setLoading] = useState(true);
  const databaseRequestId = useRef(0);
  const filterOptionsRequestId = useRef(0);
  const databaseRequest = useRef<AbortController | null>(null);
  const filterOptionsRequest = useRef<AbortController | null>(null);
  const [filterOptionsError, setFilterOptionsError] = useState(false);
  const [searchQuery, setSearchQuery] = useState(() => urlSearch.trim());
  const [isSearchPending, setSearchPending] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Advanced Filter states
  const [filterCompanyId, setFilterCompanyId] = useState('');
  const [filterBranchId, setFilterBranchId] = useState('');
  const [filterBranchLabel, setFilterBranchLabel] = useState('');
  const [filterGroupId, setFilterGroupId] = useState('');
  const [filterPositionLevel, setFilterPositionLevel] = useState('');
  const [filterIndustry, setFilterIndustry] = useState('');
  const [filterCity, setFilterCity] = useState('');

  // Sorting state
  const [sortBy, setSortBy] = useState<string>('id');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');

  const handleSort = (field: string) => {
    if (sortBy === field) {
      setSortOrder(prev => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(field);
      setSortOrder('asc');
    }
  };

  // Table scroll sync state & refs
  const topScrollRef = useRef<HTMLDivElement>(null);
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const [tableScrollWidth, setTableScrollWidth] = useState(0);

  // Pagination state
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;
  const [serverTotalItems, setServerTotalItems] = useState(0);
  const [serverTotalPages, setServerTotalPages] = useState(1);
  const [flags, setFlags] = useState<FlaggedIdentity[]>([]);
  const [flaggingDatabaseId, setFlaggingDatabaseId] = useState<number | null>(null);
  const [exportDatabases, setExportDatabases] = useState<Database[]>([]);

  const initialTab = searchParams ? searchParams.get('tab') : null;
  const [activeTabFilter, setActiveTabFilter] = useState<'all' | 'clean' | 'dirty'>(
    initialTab === 'dirty' ? 'dirty' : initialTab === 'clean' ? 'clean' : 'all'
  );

  // Selection and Custom Export states
  const [selectedDatabaseIds, setSelectedDatabaseIds] = useState<number[]>([]);
  const [tempSelectedDbIds, setTempSelectedDbIds] = useState<number[]>([]);
  const [isExportConfigModalOpen, setIsExportConfigModalOpen] = useState(false);
  const [selectedColumns, setSelectedColumns] = useState<string[]>(EXPORT_COLUMNS.map(col => col.key));

  const handleToggleSelect = (id: number) => {
    setSelectedDatabaseIds(prev => 
      prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]
    );
  };


  // Modals state
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isEmailModalOpen, setIsEmailModalOpen] = useState(false);
  const [isTakeoutModalOpen, setIsTakeoutModalOpen] = useState(false);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);

  // Focus database edit state
  const [editingDatabase, setEditingDatabase] = useState<Database | null>(null);

  // Focus database state
  const [selectedDatabase, setSelectedDatabase] = useState<Database | null>(null);
  const [databaseEmails, setDatabaseEmails] = useState<DatabaseEmail[]>([]);
  const [loadingDatabaseEmails, setLoadingEmails] = useState(false);
  const emailRequest = useRef(0);
  const [activeDropdownId, setActiveDropdownId] = useState<number | null>(null);
  const [dropdownPos, setDropdownPos] = useState<{ top: number; left: number } | null>(null);
  const dropdownTriggerRef = useRef<HTMLElement | null>(null);
  const dropdownMenuRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (activeDropdownId === null) return;
    const trigger = dropdownTriggerRef.current;
    const menu = dropdownMenuRef.current;
    if (!trigger || !menu) return;
    const close = () => { setActiveDropdownId(null); setDropdownPos(null); };
    const position = () => {
      const rect = trigger.getBoundingClientRect();
      if (!trigger.isConnected || rect.bottom <= 0 || rect.top >= window.innerHeight) { close(); return; }
      const gap = 6;
      const below = rect.bottom + gap;
      const top = below + menu.offsetHeight <= window.innerHeight - 8 ? below : rect.top - menu.offsetHeight - gap;
      setDropdownPos({
        top: Math.max(8, Math.min(top, window.innerHeight - menu.offsetHeight - 8)),
        left: Math.max(8, Math.min(rect.left, window.innerWidth - menu.offsetWidth - 8)),
      });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); close(); trigger.focus(); }
    };
    position();
    menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    window.addEventListener('scroll', position, true);
    window.addEventListener('resize', position);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('scroll', position, true);
      window.removeEventListener('resize', position);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [activeDropdownId]);

  const handleToggleDropdown = (e: React.MouseEvent, id: number) => {
    e.stopPropagation();
    if (activeDropdownId === id) {
      setActiveDropdownId(null);
      setDropdownPos(null);
    } else {
      const rect = e.currentTarget.getBoundingClientRect();
      dropdownTriggerRef.current = e.currentTarget as HTMLElement;
      setDropdownPos({ top: rect.bottom + 6, left: rect.left });
      setActiveDropdownId(id);
    }
  };

  // Focus detail state
  const [detailDatabase, setDetailDatabase] = useState<Database | null>(null);
  const [detailRouteKey, setDetailRouteKey] = useState<string | null>(null);
  const [failedProfileRoute, setFailedProfileRoute] = useState<string | null>(null);
  const [detailDatabaseEmails, setDetailEmails] = useState<DatabaseEmail[]>([]);
  const [loadingDetailDatabaseEmails, setLoadingDetailEmails] = useState(false);
  const [detailEvents, setDetailEvents] = useState<EventParticipant[]>([]);
  const [loadingDetailEvents, setLoadingDetailEvents] = useState(false);
  const [detailEmailsError, setDetailEmailsError] = useState('');
  const [detailEventsError, setDetailEventsError] = useState('');
  const detailRequest = useRef<AbortController | null>(null);

  useEffect(() => () => { detailRequest.current?.abort(); }, []);

  // Delete database target state
  const [deletingDatabase, setDeletingDatabase] = useState<Database | null>(null);

  useEffect(() => {
    void loadAuxiliaryData();
  }, []);

  const submitSearch = useCallback((value: string) => {
    clearTimeout(searchTimer.current);
    setSearchQuery(value.trim());
    setSearchPending(false);
    setCurrentPage(1);
  }, []);

  const resetSearchInput = useCallback((value: string) => {
    if (searchInput.current) searchInput.current.value = value;
    submitSearch(value);
  }, [submitSearch]);

  useEffect(() => {
    resetSearchInput(urlSearch);
  }, [urlSearch, resetSearchInput]);

  useEffect(() => () => clearTimeout(searchTimer.current), []);

  const handleSearchInput = (value: string) => {
    const nextQuery = value.trim();
    clearTimeout(searchTimer.current);
    if (!nextQuery) {
      submitSearch('');
      return;
    }

    const pending = nextQuery !== searchQuery;
    if (pending !== isSearchPending) setSearchPending(pending);
    if (!pending) return;

    databaseRequest.current?.abort();
    filterOptionsRequest.current?.abort();
    searchTimer.current = setTimeout(() => submitSearch(nextQuery), SEARCH_DELAY_MS);
  };

  async function loadAuxiliaryData() {
    try {
      const flagList = await crmService.getFlaggedIdentities();
      setFlags(flagList || []);
    } catch (err) {
      toast.error('Failed to load flagged data');
    }
  }

  const loadDatabasePage = useCallback(async (pageOverride?: number, throwOnError = false) => {
    const requestId = ++databaseRequestId.current;
    databaseRequest.current?.abort();
    const controller = new AbortController();
    databaseRequest.current = controller;
    setLoading(true);
    try {
      const response = await crmService.getDatabasesList({
        destination,
        search: searchQuery || undefined,
        groupId: filterGroupId || undefined,
        companyId: filterCompanyId || undefined,
        branchId: filterBranchId || undefined,
        positionLevel: filterPositionLevel || undefined,
        industry: filterIndustry || undefined,
        city: filterCity || undefined,
        tab: activeTabFilter,
        sortBy,
        sortOrder,
        page: pageOverride ?? currentPage,
        size: itemsPerPage
      }, controller.signal);

      if (controller.signal.aborted || requestId !== databaseRequestId.current) return;
      setDatabases(response.items || []);
      setServerTotalItems(response.total || 0);
      setServerTotalPages(response.totalPages || 1);
      setDatabaseSummary(response.summary || { all: 0, clean: 0, dirty: 0 });
      setDestinationCounts(response.destinations || { company: 0, participant: 0 });
      setDatabaseAnalytics(response.analytics || null);
    } catch (err) {
      if (!controller.signal.aborted && requestId === databaseRequestId.current) {
        setDatabases([]);
        setServerTotalItems(0);
        setServerTotalPages(1);
        setDatabaseAnalytics(null);
        toast.error('Failed to load databases list');
        if (throwOnError) throw err;
      }
    } finally {
      if (!controller.signal.aborted && requestId === databaseRequestId.current) setLoading(false);
    }
  }, [searchQuery, filterGroupId, filterCompanyId, filterBranchId, filterPositionLevel, filterIndustry, filterCity, activeTabFilter, destination, sortBy, sortOrder, currentPage]);

  const loadDatabaseFilterOptions = useCallback(async (throwOnError = false) => {
    if (destination === 'participant') return;
    const requestId = ++filterOptionsRequestId.current;
    filterOptionsRequest.current?.abort();
    const controller = new AbortController();
    filterOptionsRequest.current = controller;
    setFilterOptionsError(false);
    try {
      const response = await crmService.getDatabaseFilterOptions({
        destination,
        search: searchQuery || undefined,
        groupId: filterGroupId || undefined,
        companyId: filterCompanyId || undefined,
        branchId: filterBranchId || undefined,
        positionLevel: filterPositionLevel || undefined,
        industry: filterIndustry || undefined,
        city: filterCity || undefined,
        tab: activeTabFilter
      }, controller.signal);
      if (controller.signal.aborted || requestId !== filterOptionsRequestId.current) return;
      setDatabaseFilterOptions({
        cities: response.cities || [],
        groups: response.groups || [],
        companies: response.companies || [],
        branches: response.branches || [],
        industries: response.industries || [],
        positionLevels: response.positionLevels || []
      });
    } catch (error) {
      if (controller.signal.aborted || requestId !== filterOptionsRequestId.current) return;
      setFilterOptionsError(true);
      setDatabaseFilterOptions({
        cities: [],
        groups: [],
        companies: [],
        branches: [],
        industries: [],
        positionLevels: []
      });
      if (throwOnError) throw error;
    }
  }, [searchQuery, filterGroupId, filterCompanyId, filterBranchId, filterPositionLevel, filterIndustry, filterCity, activeTabFilter, destination]);

  const refreshDatabasePage = async (throwOnError = false) => {
    await Promise.all([
      loadDatabasePage(currentPage, throwOnError),
      loadDatabaseFilterOptions(throwOnError),
      crmService.getFlaggedIdentities().then((items) => setFlags(items || [])).catch(() => {})
    ]);
  };

  const handleAddToTikus = async (database: Database) => {
    const existingFlag = flags.find(
      flag => flag.database?.id === database.id && flag.status !== 'cleared'
    );

    if (existingFlag?.status === 'confirmed') {
      toast.info('Database ini sudah ada di Daftar Tikus.');
      return;
    }

    const fullName = ((database.firstName || '') + ' ' + (database.lastName || '')).trim();
    if (!window.confirm('Masukkan ' + (fullName || 'Database #' + database.id) + ' ke Daftar Tikus?')) return;

    setFlaggingDatabaseId(database.id);
    try {
      if (existingFlag) {
        await crmService.updateFlaggedIdentity(existingFlag.id, {
          status: 'confirmed',
          evidenceNotes: existingFlag.evidenceNotes || 'Dikonfirmasi manual dari daftar Database.'
        });
      } else {
        const primaryEmail = database.emails?.find(email => email.isPrimary)?.email || database.emails?.[0]?.email;
        await crmService.createFlaggedIdentity({
          database: { id: database.id },
          nameUsed: fullName || undefined,
          emailUsed: primaryEmail,
          phoneUsed: database.mobilePhone ? normalizePhone(database.mobilePhone) : undefined,
          flagReason: 'multiple_identity',
          evidenceNotes: 'Ditandai manual dari daftar Database.',
          status: 'confirmed'
        } as any);
      }

      toast.success((fullName || 'Database') + ' berhasil dimasukkan ke Daftar Tikus.');
      await refreshDatabasePage();
    } catch (error: any) {
      toast.error(error.message || 'Gagal memasukkan database ke Daftar Tikus.');
    } finally {
      setFlaggingDatabaseId(null);
    }
  };

  const openEditModal = (database: Database) => {
    setEditingDatabase(database);
    setIsEditModalOpen(true);
  };

  const openDeleteConfirm = (database: Database) => {
    setDeletingDatabase(database);
    setIsDeleteConfirmOpen(true);
  };

  const handleOpenDetailModal = useCallback(async (database: Database, routeKey: string | null = null) => {
    detailRequest.current?.abort();
    const controller = new AbortController();
    detailRequest.current = controller;
    const isCurrent = () => !controller.signal.aborted && detailRequest.current === controller;
    setDetailDatabase(database);
    setDetailRouteKey(routeKey);
    setIsDetailModalOpen(true);
    setDetailEmails([]);
    setDetailEvents([]);
    setDetailEmailsError('');
    setDetailEventsError('');
    setLoadingDetailEmails(true);
    setLoadingDetailEvents(true);
    await Promise.allSettled([
      crmService.getDatabaseEmails(database.id, controller.signal)
        .then(emails => { if (isCurrent()) setDetailEmails(emails); })
        .catch(() => { if (isCurrent()) setDetailEmailsError('Email kontak gagal dimuat. Silakan coba lagi.'); })
        .finally(() => { if (isCurrent()) setLoadingDetailEmails(false); }),
      crmService.getDatabaseEventParticipants(database.id, controller.signal)
        .then(events => { if (isCurrent()) setDetailEvents(events); })
        .catch(() => { if (isCurrent()) setDetailEventsError('Riwayat event gagal dimuat. Silakan coba lagi.'); })
        .finally(() => { if (isCurrent()) setLoadingDetailEvents(false); }),
    ]);
  }, []);

  const closeDetail = useCallback(() => {
    detailRequest.current?.abort();
    detailRequest.current = null;
    setIsDetailModalOpen(false);
    setDetailDatabase(null);
    setDetailEmails([]);
    setDetailEvents([]);
    setDetailEmailsError('');
    setDetailEventsError('');
    setLoadingDetailEmails(false);
    setLoadingDetailEvents(false);
  }, []);

  useEffect(() => {
    if (!Number.isSafeInteger(profileId)) return;
    const controller = new AbortController();
    crmService.getDatabaseById(profileId, controller.signal)
      .then(database => {
        if (controller.signal.aborted) return;
        if (database?.id !== profileId || (database.databaseDestination ?? 'company') !== destination) {
          setFailedProfileRoute(profileRouteKey);
          return;
        }
        void handleOpenDetailModal(database, profileRouteKey);
      })
      .catch(() => { if (!controller.signal.aborted) setFailedProfileRoute(profileRouteKey); });
    return () => {
      controller.abort();
      closeDetail();
      setFailedProfileRoute(null);
    };
  }, [closeDetail, destination, handleOpenDetailModal, profileId, profileRouteKey]);

  const handleCloseDetailModal = () => {
    closeDetail();
    if (profileRouteKey === null) return;
    const query = new URLSearchParams(searchParams.toString());
    query.delete('profileId');
    const suffix = query.toString();
    router.replace(`/dashboard/database${suffix ? `?${suffix}` : ''}`, { scroll: false });
  };

  const handleInstitutionChange = (id: number, institution: DatabaseInstitution) => {
    const updated = { institutionCompanyId: institution.institutionCompanyId, institutionName: institution.institutionName ?? undefined };
    setDetailDatabase(current => current?.id === id ? { ...current, ...updated } : current);
    setDatabases(current => current.map(database => database.id === id ? { ...database, ...updated } : database));
    void loadDatabasePage();
  };

  const handleOpenEmailModal = async (database: Database) => {
    if (!isAdmin && !isManager) return;
    const request = ++emailRequest.current;
    setSelectedDatabase(database);
    setIsEmailModalOpen(true);
    setDatabaseEmails([]);
    setLoadingEmails(true);
    try {
      const emails = await crmService.getDatabaseEmails(database.id);
      if (request === emailRequest.current) setDatabaseEmails(emails);
    } catch (err) {
      if (request === emailRequest.current) toast.error('Failed to load emails for this database');
    } finally {
      if (request === emailRequest.current) setLoadingEmails(false);
    }
  };

  const handleOpenTakeoutModal = (database: Database) => {
    setSelectedDatabase(database);
    setIsTakeoutModalOpen(true);
  };

  // Dynamic dropdown options based on active filters
  const filteredCompanyOptions = databaseFilterOptions.companies;
  const companySelectItems = useMemo(() => filteredCompanyOptions.map(company => (
    <SelectItem key={company.id} value={String(company.id)}>{company.name}</SelectItem>
  )), [filteredCompanyOptions]);
  const branchSelectItems = useMemo(() => {
    const companyNames = new Map(filteredCompanyOptions.map(company => [company.id, company.name]));
    return databaseFilterOptions.branches.map(branch => (
      <SelectItem key={branch.id} value={String(branch.id)}>
        {branch.name}{!filterCompanyId && ` — ${companyNames.get(branch.companyId) || `Company #${branch.companyId}`}`}
      </SelectItem>
    ));
  }, [databaseFilterOptions.branches, filteredCompanyOptions, filterCompanyId]);
  // Keep a selected value visible even when another filter leaves zero matching records.
  const filteredIndustryOptions = Array.from(new Set([
    ...databaseFilterOptions.industries,
    ...(filterIndustry ? [filterIndustry] : [])
  ]));
  const filteredGroupOptions = databaseFilterOptions.groups;
  const filteredCityOptions = databaseFilterOptions.cities;
  const filteredPositionOptions = databaseFilterOptions.positionLevels;
  const modalCompanies: Company[] = [
    ...databases
      .map((database) => database.company)
      .filter((company): company is Company => Boolean(company?.id)),
    ...(editingDatabase?.company ? [editingDatabase.company] : []),
    ...(detailDatabase?.company ? [detailDatabase.company] : []),
    ...(selectedDatabase?.company ? [selectedDatabase.company] : [])
  ].filter((company, index, array) => array.findIndex((item) => item.id === company.id) === index);

  const handleGroupChange = (groupId: string) => {
    setFilterGroupId(groupId);
    setFilterBranchId('');
    if (groupId && filterCompanyId && !filteredCompanyOptions.some((company) => company.id.toString() === filterCompanyId)) {
      setFilterCompanyId('');
    }
  };

  const handleCompanyChange = (companyId: string) => {
    setFilterCompanyId(companyId);
    setFilterBranchId('');
  };

  const handleIndustryChange = (industry: string) => {
    setFilterIndustry(industry);
  };

  const handleCityChange = (city: string) => {
    setFilterCity(city);
  };

  const isSearching = loading || isSearchPending;
  const isFilterActive = searchQuery || isSearchPending || filterGroupId || filterCompanyId || filterBranchId || filterPositionLevel || filterIndustry || filterCity || sortBy !== 'id' || sortOrder !== 'asc' || activeTabFilter !== 'all';

  const handleResetFilters = useCallback(() => {
    resetSearchInput('');
    setFilterGroupId('');
    setFilterCompanyId('');
    setFilterBranchId('');
    setFilterBranchLabel('');
    setFilterPositionLevel('');
    setFilterIndustry('');
    setFilterCity('');
    setSortBy('id');
    setSortOrder('asc');
    setActiveTabFilter('all');
  }, [resetSearchInput]);

  const handleDestinationChange = (category: 'company' | 'participant') => {
    if (category === destination) return;
    const query = new URLSearchParams(searchParams.toString());
    query.set('destination', category);
    query.delete('search');
    query.delete('tab');
    query.delete('profileId');
    router.push(`/dashboard/database?${query.toString()}`, { scroll: false });
  };

  useEffect(() => {
    if (previousDestination.current !== destination) {
      handleResetFilters();
      setDatabases([]);
      setDatabaseAnalytics(null);
      resetSearchInput(urlSearch);
      setSelectedDatabaseIds([]);
      setTempSelectedDbIds([]);
      setExportDatabases([]);
      previousDestination.current = destination;
    }
    const tab = searchParams.get('tab');
    setActiveTabFilter(tab === 'dirty' ? 'dirty' : tab === 'clean' ? 'clean' : 'all');
  }, [destination, searchParams, urlSearch, handleResetFilters, resetSearchInput]);

  const filteredDatabases = databases;
  const showDetailModal = isDetailModalOpen && detailRouteKey === profileRouteKey;
  const currentDatabases = databases;
  const isAllSelected = currentDatabases.length > 0 && currentDatabases.every(d => selectedDatabaseIds.includes(d.id));

  const handleToggleSelectAll = () => {
    if (isAllSelected) {
      const filteredIds = currentDatabases.map(d => d.id);
      setSelectedDatabaseIds(prev => prev.filter(id => !filteredIds.includes(id)));
    } else {
      const filteredIds = currentDatabases.map(d => d.id);
      setSelectedDatabaseIds(prev => {
        const newSelection = [...prev];
        filteredIds.forEach(id => {
          if (!newSelection.includes(id)) {
            newSelection.push(id);
          }
        });
        return newSelection;
      });
    }
  };

  const listQueryKey = JSON.stringify([searchQuery, filterCompanyId, filterBranchId, filterGroupId, filterPositionLevel, filterIndustry, filterCity, sortBy, sortOrder, activeTabFilter, destination]);
  const previousListQuery = useRef(listQueryKey);
  useEffect(() => {
    if (isSearchPending) return;
    const queryChanged = previousListQuery.current !== listQueryKey;
    previousListQuery.current = listQueryKey;
    if (queryChanged && currentPage !== 1) {
      setCurrentPage(1);
      return;
    }
    void loadDatabasePage();
    return () => {
      databaseRequestId.current += 1;
      databaseRequest.current?.abort();
    };
  }, [currentPage, isSearchPending, listQueryKey, loadDatabasePage]);

  useEffect(() => {
    if (isSearchPending) return;
    void loadDatabaseFilterOptions();
    return () => {
      filterOptionsRequestId.current += 1;
      filterOptionsRequest.current?.abort();
    };
  }, [isSearchPending, loadDatabaseFilterOptions]);

  // Update table scroll width for top scrollbar sync
  useEffect(() => {
    if (tableRef.current) {
      setTableScrollWidth(tableRef.current.scrollWidth);
    }
  }, [databases, currentPage]);

  const totalItems = serverTotalItems;
  const totalPages = serverTotalPages;
  const indexOfFirstItem = totalItems === 0 ? 0 : ((currentPage - 1) * itemsPerPage) + 1;
  const indexOfLastItem = Math.min(currentPage * itemsPerPage, totalItems);

  const handleOpenExportConfig = async () => {
    if (isSearching) return;
    if (filteredDatabases.length === 0) {
      toast.error("Tidak ada data database untuk di-export.");
      return;
    }
    try {
      const response = await crmService.exportDatabases({
        destination,
        search: searchQuery || undefined,
        groupId: filterGroupId || undefined,
        companyId: filterCompanyId || undefined,
        branchId: filterBranchId || undefined,
        positionLevel: filterPositionLevel || undefined,
        industry: filterIndustry || undefined,
        city: filterCity || undefined,
        tab: activeTabFilter,
        sortBy,
        sortOrder
      });
      setExportDatabases(response.items || []);
      setSelectedColumns(EXPORT_COLUMNS.filter(column => destination !== 'participant' || !['companyEmail', 'hardware', 'linkedin', 'city', 'eventHistory'].includes(column.key)).map(column => column.key));
    } catch {
      setExportDatabases(databases);
    }
    setIsExportConfigModalOpen(true);
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-200 text-slate-900">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">{destination === 'participant' ? 'Database Peserta' : 'Database Perusahaan'}</h2>
          <p className="text-sm text-slate-500 mt-1">Lihat kontak melalui submenu Perusahaan atau Peserta. Import dan sync dari event mengikuti jenis event yang dipilih sejak awal.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3 self-start sm:self-auto">
          {filteredDatabases.length > 0 && (
            <button
              onClick={handleOpenExportConfig}
              disabled={isSearching}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-white border border-slate-200 hover:bg-slate-50 active:bg-slate-100 text-slate-700 text-sm font-bold rounded-xl shadow-sm transition-all disabled:opacity-50"
            >
              <Download className="w-4 h-4 text-slate-500" />
              Export Excel
            </button>
          )}
          {!isUser && (
            <>
              <button
                onClick={() => setIsImportModalOpen(true)}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-white border border-slate-200 hover:bg-slate-50 active:bg-slate-100 text-slate-700 text-sm font-bold rounded-xl shadow-sm transition-all"
              >
                <Upload className="w-4 h-4 text-slate-500" />
                Import Excel
              </button>
              <button
                onClick={() => setIsCreateModalOpen(true)}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white text-sm font-bold rounded-xl shadow-md shadow-blue-600/10 transition-all"
              >
                <Plus className="w-4 h-4" />
                Add Database
              </button>
            </>
          )}
        </div>
      </div>

      <section aria-label="Jenis database" className="space-y-3">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Tujuan database">
          {([
            ['company', 'Database Perusahaan', destinationCounts.company],
            ['participant', 'Database Peserta', destinationCounts.participant],
          ] as const).map(([category, label, count]) => (
            <button
              key={category}
              id={`database-${category}-tab`}
              type="button"
              role="tab"
              aria-selected={destination === category}
              aria-controls="database-category-panel"
              tabIndex={destination === category ? 0 : -1}
              onClick={() => handleDestinationChange(category)}
              onKeyDown={event => {
                if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                event.preventDefault();
                const next = event.key === 'Home' ? 'company' : event.key === 'End' ? 'participant'
                  : category === 'company' ? 'participant' : 'company';
                handleDestinationChange(next);
                event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`#database-${next}-tab`)?.focus();
              }}
              className={`rounded-xl border px-5 py-2.5 text-sm font-bold transition-colors ${destination === category
                ? 'border-blue-600 bg-blue-600 text-white shadow-sm'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'}`}
            >
              {label} ({count.toLocaleString()})
            </button>
          ))}
        </div>
        <p className="text-xs leading-5 text-slate-500">
          {destination === 'participant'
            ? 'Peserta event, termasuk yang memakai email pribadi, kampus, atau kantor. Event Peserta / Publik mengirim datanya ke sini; nama dan minimal email valid atau HP/WhatsApp cukup untuk status Bersih. Nama kosong tetap boleh tersimpan sebagai Data Kotor.'
            : 'Kontak bisnis yang dimasukkan ke Database Perusahaan. Email institusi/perusahaan tetap wajib untuk status Bersih; tujuan tidak ditentukan otomatis dari domain email.'}
        </p>
      </section>

      <div id="database-category-panel" role="tabpanel" aria-labelledby={`database-${destination}-tab`} className="space-y-6">
      {/* Quality Status Tab Pills */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        <button
          onClick={() => setActiveTabFilter('all')}
          className={`px-4 py-2 text-xs font-bold rounded-xl transition-all ${
            activeTabFilter === 'all'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
          }`}
        >
          Semua Data ({databaseSummary.all})
        </button>
        <button
          onClick={() => setActiveTabFilter('clean')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-xl transition-all ${
            activeTabFilter === 'clean'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
          }`}
        >
          <CheckCircle className="w-3.5 h-3.5" />
          Database Bersih ({databaseSummary.clean})
        </button>
        <button
          onClick={() => setActiveTabFilter('dirty')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-xl transition-all ${
            activeTabFilter === 'dirty'
              ? 'bg-amber-600 text-white shadow-sm'
              : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
          }`}
        >
          <AlertCircle className="w-3.5 h-3.5" />
          Database Kotor ({databaseSummary.dirty})
        </button>
      </div>

      {/* Advanced Filters Area */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex items-center flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
            {isSearching ? <Loader2 aria-hidden="true" className="mr-2 h-5 w-5 shrink-0 animate-spin text-blue-600" /> : <Search aria-hidden="true" className="mr-2 h-5 w-5 shrink-0 text-slate-400" />}
            <input
              type="search"
              aria-label="Cari database"
              placeholder={destination === 'participant' ? 'Cari nama, email, HP/WhatsApp, atau institusi...' : 'Cari nama, company, cabang, jabatan, atau telepon...'}
              ref={searchInput}
              defaultValue={urlSearch}
              onChange={e => {
                if (!(e.nativeEvent as InputEvent).isComposing) handleSearchInput(e.currentTarget.value);
              }}
              onCompositionStart={() => clearTimeout(searchTimer.current)}
              onCompositionEnd={e => handleSearchInput(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) submitSearch(e.currentTarget.value);
              }}
              className="min-w-0 flex-1 bg-transparent text-sm text-slate-900 placeholder-slate-400 focus:outline-none"
            />
          </div>
          {isFilterActive && (
            <button
              onClick={handleResetFilters}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-slate-100 hover:bg-slate-205 active:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl border border-slate-200 transition-all self-start md:self-auto"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Reset Filters
            </button>
          )}
        </div>

        <p role="status" className="min-h-5 text-xs text-slate-500">
          {isSearching ? (databases.length > 0 ? 'Memperbarui hasil, daftar sebelumnya tetap ditampilkan...' : 'Mencari database...') : `${serverTotalItems.toLocaleString()} database ditemukan`}
        </p>

        {destination === 'company' && <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 pt-2 border-t border-slate-100">
          <div>
            <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">City</label>
            <Select
              value={filterCity || 'ALL'}
              onValueChange={(val) => handleCityChange(val === 'ALL' ? '' : val)}
            >
              <SelectTrigger className="w-full h-9 px-3 py-2 bg-slate-50 border border-slate-200 focus:border-blue-500 rounded-xl text-slate-900 text-xs focus:outline-none transition-all focus:bg-white shadow-none">
                <SelectValue placeholder="All Cities" />
              </SelectTrigger>
              <SelectContent side="bottom" sideOffset={4} className="bg-white border border-slate-200 shadow-xl rounded-xl z-50">
                <SelectItem value="ALL">All Cities</SelectItem>
                {filteredCityOptions.map((city) => (
                  <SelectItem key={city.value} value={city.value}>{city.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">Group</label>
            <Select
              value={filterGroupId || 'ALL'}
              onValueChange={(val) => handleGroupChange(val === 'ALL' ? '' : val)}
            >
              <SelectTrigger className="w-full h-9 px-3 py-2 bg-slate-50 border border-slate-200 focus:border-blue-500 rounded-xl text-slate-900 text-xs focus:outline-none transition-all focus:bg-white shadow-none">
                <SelectValue placeholder="All Groups" />
              </SelectTrigger>
              <SelectContent side="bottom" sideOffset={4} className="bg-white border border-slate-200 shadow-xl rounded-xl z-50">
                <SelectItem value="ALL">All Groups</SelectItem>
                {filteredGroupOptions.map((g) => (
                  <SelectItem key={g.id} value={String(g.id)}>{g.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">Company</label>
            <Select
              value={filterCompanyId || 'ALL'}
              onValueChange={(val) => handleCompanyChange(val === 'ALL' ? '' : val)}
            >
              <SelectTrigger className="w-full h-9 px-3 py-2 bg-slate-50 border border-slate-200 focus:border-blue-500 rounded-xl text-slate-900 text-xs focus:outline-none transition-all focus:bg-white shadow-none">
                <SelectValue placeholder="All Companies" />
              </SelectTrigger>
              <SelectContent side="bottom" sideOffset={4} className="bg-white border border-slate-200 shadow-xl rounded-xl z-50">
                <SelectItem value="ALL">All Companies</SelectItem>
                {companySelectItems}
              </SelectContent>
            </Select>
          </div>

          <div>
            <label htmlFor="database-branch-filter" className="block text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">Cabang/Kantor</label>
            <Select value={filterBranchId || 'ALL'} onValueChange={(value) => {
              setFilterBranchId(value === 'ALL' ? '' : value);
              setFilterBranchLabel(databaseFilterOptions.branches.find(branch => String(branch.id) === value)?.name || '');
            }}>
              <SelectTrigger id="database-branch-filter" className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 shadow-none">
                <SelectValue placeholder="Semua cabang" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">Semua cabang</SelectItem>
                {filterBranchId && !databaseFilterOptions.branches.some(branch => String(branch.id) === filterBranchId) && (
                  <SelectItem value={filterBranchId}>{filterBranchLabel}</SelectItem>
                )}
                {branchSelectItems}
              </SelectContent>
            </Select>
          </div>
          <div>
            <label htmlFor="database-industry-filter" className="block text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">Industry</label>
            <Select
              value={filterIndustry || 'ALL'}
              onValueChange={(val) => handleIndustryChange(val === 'ALL' ? '' : val)}
            >
              <SelectTrigger id="database-industry-filter" className="w-full h-9 px-3 py-2 bg-slate-50 border border-slate-200 focus:border-blue-500 rounded-xl text-slate-900 text-xs focus:outline-none transition-all focus:bg-white shadow-none">
                <SelectValue placeholder="All Industries" />
              </SelectTrigger>
              <SelectContent side="bottom" sideOffset={4} className="bg-white border border-slate-200 shadow-xl rounded-xl z-50">
                <SelectItem value="ALL">All Industries</SelectItem>
                {filteredIndustryOptions.map((ind) => (
                  <SelectItem key={ind} value={ind}>{ind}</SelectItem>
                ))}
                {filteredIndustryOptions.length === 0 && (
                  <div className="px-3 py-2 text-xs text-slate-500">Tidak ada pilihan industry untuk filter ini.</div>
                )}
              </SelectContent>
            </Select>
            {filterOptionsError && (
              <button type="button" onClick={() => void loadDatabaseFilterOptions()} className="mt-1 text-xs text-red-600 hover:underline">
                Gagal memuat filter. Coba lagi
              </button>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">Position Level</label>
            <Select
              value={filterPositionLevel || 'ALL'}
              onValueChange={(val) => setFilterPositionLevel(val === 'ALL' ? '' : val)}
            >
              <SelectTrigger className="w-full h-9 px-3 py-2 bg-slate-50 border border-slate-200 focus:border-blue-500 rounded-xl text-slate-900 text-xs focus:outline-none transition-all focus:bg-white shadow-none">
                <SelectValue placeholder="All Levels" />
              </SelectTrigger>
              <SelectContent side="bottom" sideOffset={4} className="bg-white border border-slate-200 shadow-xl rounded-xl z-50">
                <SelectItem value="ALL">All Levels</SelectItem>
                {filteredPositionOptions.map((level) => (
                  <SelectItem key={level} value={level}>{level}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>}
      </div>


      {/* Databases List Table */}
      {loading && filteredDatabases.length === 0 ? (
        <div className="h-[40vh] flex items-center justify-center">
          <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
        </div>
      ) : filteredDatabases.length === 0 ? (
        <div className="p-12 text-center border border-slate-200 rounded-2xl bg-white shadow-sm">
          <Users className="w-10 h-10 text-slate-400 mx-auto mb-3" />
          <h3 className="font-bold text-slate-700">No databases found</h3>
          <p className="text-xs text-slate-500 mt-1">
            {searchQuery ? 'Try adjusting your search criteria.' : 'Create a new database to populate the database.'}
          </p>
        </div>
      ) : (
        <div aria-busy={isSearching} className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
          {/* Top Horizontal Scrollbar */}
          <div
            ref={topScrollRef}
            onScroll={() => {
              if (topScrollRef.current && tableScrollRef.current) {
                tableScrollRef.current.scrollLeft = topScrollRef.current.scrollLeft;
              }
            }}
            className="overflow-x-auto border-b border-slate-100 bg-slate-50/50"
          >
            <div style={{ width: tableScrollWidth ? `${tableScrollWidth}px` : '2200px', height: '10px' }} />
          </div>

          <div
            ref={tableScrollRef}
            onScroll={() => {
              if (topScrollRef.current && tableScrollRef.current) {
                topScrollRef.current.scrollLeft = tableScrollRef.current.scrollLeft;
              }
            }}
            className="overflow-x-auto"
          >
            <table ref={tableRef} className="w-full text-left border-collapse text-sm">
              <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200">
                <tr className="text-slate-500 uppercase tracking-wider text-xs font-semibold whitespace-nowrap text-left">
                  <th className="py-3 px-4 text-xs font-semibold text-slate-500 uppercase tracking-wider text-left sticky left-0 bg-slate-50 z-10">Actions</th>
                  <th aria-label="Kelengkapan data" className="py-3 px-3 text-xs font-semibold text-slate-500 uppercase tracking-wider w-10 text-center"></th>
                  {destination === 'participant' && <th className="py-3 px-4">No</th>}
                  <th
                    onClick={() => handleSort('groupName')}
                    className="py-3 px-4 text-xs font-semibold text-slate-500 uppercase tracking-wider cursor-pointer hover:bg-slate-100 transition-colors select-none group/th"
                  >
                    <div className="flex items-center gap-1.5">
                      <span>Nama Group/Holding Company</span>
                      {sortBy === 'groupName' ? (
                        sortOrder === 'asc' ? <ArrowUp className="w-3.5 h-3.5 text-blue-600 shrink-0" /> : <ArrowDown className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-300 opacity-0 group-hover/th:opacity-100 transition-opacity shrink-0" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort('brandName')}
                    className="py-3 px-4 text-xs font-semibold text-slate-500 uppercase tracking-wider cursor-pointer hover:bg-slate-100 transition-colors select-none group/th"
                  >
                    <div className="flex items-center gap-1.5">
                      <span>Nama Brand</span>
                      {sortBy === 'brandName' ? (
                        sortOrder === 'asc' ? <ArrowUp className="w-3.5 h-3.5 text-blue-600 shrink-0" /> : <ArrowDown className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-300 opacity-0 group-hover/th:opacity-100 transition-opacity shrink-0" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort('companyName')}
                    className="py-3 px-4 text-xs font-semibold text-slate-500 uppercase tracking-wider cursor-pointer hover:bg-slate-100 transition-colors select-none group/th"
                  >
                    <div className="flex items-center gap-1.5">
                      <span>Company Name</span>
                      {sortBy === 'companyName' ? (
                        sortOrder === 'asc' ? <ArrowUp className="w-3.5 h-3.5 text-blue-600 shrink-0" /> : <ArrowDown className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-300 opacity-0 group-hover/th:opacity-100 transition-opacity shrink-0" />
                      )}
                    </div>
                  </th>
                  <th className="py-3 px-4 text-xs font-semibold text-slate-500 uppercase tracking-wider">Salutation</th>
                  <th
                    onClick={() => handleSort('firstName')}
                    className="py-3 px-4 text-xs font-semibold text-slate-500 uppercase tracking-wider cursor-pointer hover:bg-slate-100 transition-colors select-none group/th"
                  >
                    <div className="flex items-center gap-1.5">
                      <span>First Name</span>
                      {sortBy === 'firstName' ? (
                        sortOrder === 'asc' ? <ArrowUp className="w-3.5 h-3.5 text-blue-600 shrink-0" /> : <ArrowDown className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-300 opacity-0 group-hover/th:opacity-100 transition-opacity shrink-0" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort('lastName')}
                    className="py-3 px-4 text-xs font-semibold text-slate-500 uppercase tracking-wider cursor-pointer hover:bg-slate-100 transition-colors select-none group/th"
                  >
                    <div className="flex items-center gap-1.5">
                      <span>Last Name</span>
                      {sortBy === 'lastName' ? (
                        sortOrder === 'asc' ? <ArrowUp className="w-3.5 h-3.5 text-blue-600 shrink-0" /> : <ArrowDown className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-300 opacity-0 group-hover/th:opacity-100 transition-opacity shrink-0" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort('position')}
                    className="py-3 px-4 text-xs font-semibold text-slate-500 uppercase tracking-wider cursor-pointer hover:bg-slate-100 transition-colors select-none group/th"
                  >
                    <div className="flex items-center gap-1.5">
                      <span>Position</span>
                      {sortBy === 'position' ? (
                        sortOrder === 'asc' ? <ArrowUp className="w-3.5 h-3.5 text-blue-600 shrink-0" /> : <ArrowDown className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-300 opacity-0 group-hover/th:opacity-100 transition-opacity shrink-0" />
                      )}
                    </div>
                  </th>
                  <th className="py-3 px-4 text-xs font-semibold text-slate-500 uppercase tracking-wider">Division</th>
                  <th
                    onClick={() => handleSort('jobTitle')}
                    className="py-3 px-4 text-xs font-semibold text-slate-500 uppercase tracking-wider cursor-pointer hover:bg-slate-100 transition-colors select-none group/th"
                  >
                    <div className="flex items-center gap-1.5">
                      <span>Jobtitle</span>
                      {sortBy === 'jobTitle' ? (
                        sortOrder === 'asc' ? <ArrowUp className="w-3.5 h-3.5 text-blue-600 shrink-0" /> : <ArrowDown className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-300 opacity-0 group-hover/th:opacity-100 transition-opacity shrink-0" />
                      )}
                    </div>
                  </th>
                  <th className="py-4 px-4 text-xs font-bold text-slate-500 uppercase tracking-wider">Address</th>
                  <th className="py-4 px-4 text-xs font-bold text-slate-500 uppercase tracking-wider">Office Phone</th>
                  <th className="py-4 px-4 text-xs font-bold text-slate-500 uppercase tracking-wider">Mobile Phone</th>
                  {destination !== 'participant' && <th className="py-4 px-4 text-xs font-bold text-slate-500 uppercase tracking-wider">Company Email Address</th>}
                  <th className="py-4 px-4 text-xs font-bold text-slate-500 uppercase tracking-wider">Personal Email Address</th>
                  <th
                    onClick={() => handleSort('industry')}
                    className="py-4 px-4 text-xs font-bold text-slate-500 uppercase tracking-wider cursor-pointer hover:bg-slate-100/80 transition-colors select-none group/th"
                  >
                    <div className="flex items-center gap-1.5">
                      <span>Industry</span>
                      {sortBy === 'industry' ? (
                        sortOrder === 'asc' ? <ArrowUp className="w-3.5 h-3.5 text-blue-600 shrink-0" /> : <ArrowDown className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-300 opacity-0 group-hover/th:opacity-100 transition-opacity shrink-0" />
                      )}
                    </div>
                  </th>
                  <th className="py-4 px-4 text-xs font-bold text-slate-500 uppercase tracking-wider">Company Size (Revenue)</th>
                  <th className="py-4 px-4 text-xs font-bold text-slate-500 uppercase tracking-wider">Company Size (Employee)</th>
                  {destination !== 'participant' && <th className="py-4 px-4 text-xs font-bold text-slate-500 uppercase tracking-wider">Company Hardware</th>}
                  {destination !== 'participant' && <th className="py-4 px-4 text-xs font-bold text-slate-500 uppercase tracking-wider">Linkedin Link</th>}
                  <th className="py-4 px-4 text-xs font-bold text-slate-500 uppercase tracking-wider">Cabang/Kantor</th>
                  {destination !== 'participant' && <th
                    onClick={() => handleSort('city')}
                    className="py-4 px-4 text-xs font-bold text-slate-500 uppercase tracking-wider cursor-pointer hover:bg-slate-100/80 transition-colors select-none group/th"
                  >
                    <div className="flex items-center gap-1.5">
                      <span>City</span>
                      {sortBy === 'city' ? (
                        sortOrder === 'asc' ? <ArrowUp className="w-3.5 h-3.5 text-blue-600 shrink-0" /> : <ArrowDown className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-300 opacity-0 group-hover/th:opacity-100 transition-opacity shrink-0" />
                      )}
                    </div>
                  </th>}
                  <th className="py-4 px-4 text-xs font-bold text-slate-500 uppercase tracking-wider">Postal Code</th>
                  <th className="py-4 px-4 text-xs font-bold text-slate-500 uppercase tracking-wider">Company Website</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {currentDatabases.map((c, idx, slicedArray) => {
                  const office = getContactOffice(c);
                  const organization = getContactOrganization(c, destination);
                  const contactLabel = [c.firstName, c.lastName].filter(Boolean).join(' ').trim()
                    || c.emails?.find(email => email?.email?.trim())?.email?.trim()
                    || c.mobilePhone?.trim() || 'kontak tanpa nama';
                  const isNearBottom = slicedArray.length <= 2 || idx >= slicedArray.length - 2;
                  
                  // 1. Get flags from database
                  const dbFlags = flags.filter(f => f.database?.id === c.id && f.status !== 'cleared');
                  
                  // 2. Compute dynamic client-side duplicate indications
                  const localFlags: any[] = [];
                  
                  if (c.mobilePhone) {
                    const normCurrent = normalizePhone(c.mobilePhone);
                    const matchingDatabases = databases.filter(other => 
                      other.id !== c.id && 
                      other.isActive && 
                      other.mobilePhone && 
                      normalizePhone(other.mobilePhone) === normCurrent &&
                      (other.firstName !== c.firstName || other.lastName !== c.lastName)
                    );
                    if (matchingDatabases.length > 0) {
                      localFlags.push({
                        flagReason: 'duplicate_phone',
                        evidenceNotes: `Nomor telepon sama dengan ${matchingDatabases.map(m => `${m.firstName} ${m.lastName}`).join(', ')}`
                      });
                    }
                  }
                  
                  if (c.emails && c.emails.length > 0) {
                    c.emails.forEach(ce => {
                      if (!ce.email) return;
                      const matchingDatabases = findPersonalEmailConflicts(c, ce, databases);
                      if (matchingDatabases.length > 0) {
                        localFlags.push({
                          flagReason: 'duplicate_email',
                          evidenceNotes: `Email ${ce.email} sama dengan ${matchingDatabases.map(m => `${m.firstName} ${m.lastName}`).join(', ')}`
                        });
                      }
                    });
                  }
                  
                  // 3. Match unlinked manual Flagged Identities by subscriber phone digits or email
                  if (flags && flags.length > 0) {
                    const cPhoneDigits = c.mobilePhone ? c.mobilePhone.replace(/[^0-9]/g, '').replace(/^62|^0/, '') : '';
                    flags.forEach(f => {
                      if (f.status === 'cleared') return;
                      if (f.database?.id === c.id) return; // already in dbFlags

                      let matched = false;
                      if (f.phoneUsed && cPhoneDigits) {
                        const fDigits = f.phoneUsed.replace(/[^0-9]/g, '').replace(/^62|^0/, '');
                        if (fDigits && fDigits === cPhoneDigits) {
                          matched = true;
                        }
                      }
                      if (!matched && f.emailUsed && c.emails) {
                        const fEmail = f.emailUsed.trim().toLowerCase();
                        if (c.emails.some(e => e.email && e.email.trim().toLowerCase() === fEmail)) {
                          matched = true;
                        }
                      }
                      if (matched) {
                        localFlags.push({
                          flagReason: f.flagReason || 'duplicate_phone',
                          evidenceNotes: `Nomor/email terdaftar di Spam List Flagged Identities (${f.nameUsed || 'Profile ' + f.id})`
                        });
                      }
                    });
                  }
                  
                  const allFlags = [...dbFlags, ...localFlags];
                  const isFlaggedTikus = allFlags.length > 0;
                  const hasConfirmedFlag = dbFlags.some(f => f.status === 'confirmed');

                  return (
                    <tr
                      key={c.id}
                      onClick={() => handleOpenDetailModal(c)}
                      className={`group transition-all cursor-pointer group/row ${
                        !c.isActive
                          ? 'opacity-60 bg-slate-50/20 hover:bg-slate-50/80'
                          : isFlaggedTikus && !hasConfirmedFlag
                          ? 'bg-amber-50/40 hover:bg-amber-50/70 border-l-2 border-l-amber-400'
                          : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <td
                        onClick={(e) => e.stopPropagation()}
                        className={`py-4 px-4 text-sm text-left sticky left-0 ${
                          !c.isActive
                            ? 'bg-slate-50/90'
                            : isFlaggedTikus && !hasConfirmedFlag
                            ? 'bg-amber-50/90'
                            : 'bg-white'
                        } group-hover:bg-slate-50/90 ${activeDropdownId === c.id ? 'z-30' : 'z-10'} shadow-[4px_0_8px_-4px_rgba(0,0,0,0.1)] transition-colors`}
                      >
                        <div className="inline-flex items-center justify-start gap-2">
                          {isFlaggedTikus && !hasConfirmedFlag && (
                            <span
                              className="inline-flex items-center gap-1 cursor-help px-2 py-0.5 text-xs font-semibold bg-amber-100/90 border border-amber-300 text-amber-800 rounded-md shrink-0 transition-colors shadow-2xs"
                              title={`Mencurigakan / Dicurigai Tikus:\n• ${allFlags.map(f => `${f.flagReason === 'duplicate_phone' ? 'Nomor telepon duplikat dengan nama lain' : f.flagReason === 'duplicate_email' ? 'Email duplikat dengan nama lain' : f.flagReason || 'Aktivitas mencurigakan'}: ${f.evidenceNotes || ''}`).join('\n• ')}`}
                            >
                              <ShieldAlert className="w-3 h-3 text-amber-600 shrink-0" />
                              Suspected
                            </span>
                          )}
                          {!c.isActive && (
                            <span className="inline-flex items-center px-2 py-0.5 text-xs font-semibold bg-red-100/90 border border-red-300 text-red-800 rounded-md shrink-0 shadow-2xs">
                              INACTIVE
                            </span>
                          )}
                          <div className="relative text-left">
                            <button
                              onClick={(e) => handleToggleDropdown(e, c.id)}
                              className="inline-flex p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors border border-slate-200 bg-white shadow-sm"
                              title="Actions"
                              aria-label={`Aksi untuk ${contactLabel}`}
                              aria-expanded={activeDropdownId === c.id}
                              aria-controls={activeDropdownId === c.id ? 'database-row-actions' : undefined}
                              type="button"
                            >
                              <MoreVertical className="w-4 h-4" />
                            </button>

                            {activeDropdownId === c.id && dropdownPos && createPortal(
                              <>
                                {/* Overlay to close when clicking outside */}
                                <div
                                  className="fixed inset-0 z-40 bg-transparent"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    setActiveDropdownId(null);
                                    setDropdownPos(null);
                                  }}
                                />
                                <div
                                  ref={dropdownMenuRef}
                                  id="database-row-actions"
                                  role="group"
                                  aria-label="Aksi database"
                                  onClick={event => event.stopPropagation()}
                                  style={{
                                    position: 'fixed',
                                    top: `${dropdownPos.top}px`,
                                    left: `${dropdownPos.left}px`,
                                  }}
                                  className="w-48 max-h-[calc(100dvh-16px)] overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-2xl z-50 py-1.5 text-left"
                                >
                                  {!isUser && (
                                    <button
                                      onClick={() => {
                                        setActiveDropdownId(null);
                                        setDropdownPos(null);
                                        openEditModal(c);
                                      }}
                                      className="w-full px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors flex items-center gap-2"
                                    >
                                      <Edit2 className="w-3.5 h-3.5 text-slate-400" />
                                      Edit Database
                                    </button>
                                  )}

                                  {(isAdmin || isManager) && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setActiveDropdownId(null);
                                        setDropdownPos(null);
                                        void handleOpenEmailModal(c);
                                      }}
                                      className="w-full px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors flex items-center gap-2"
                                    >
                                      <Mail className="w-3.5 h-3.5 text-slate-400" />
                                      Kelola Email
                                    </button>
                                  )}

                                  {!isUser && (
                                    <button
                                      onClick={() => {
                                        setActiveDropdownId(null);
                                        setDropdownPos(null);
                                        void handleAddToTikus(c);
                                      }}
                                      disabled={hasConfirmedFlag || flaggingDatabaseId === c.id}
                                      className="flex w-full items-center gap-2 whitespace-nowrap px-4 py-2 text-left text-xs font-semibold text-red-700 transition-colors hover:bg-red-50 hover:text-red-900 disabled:cursor-not-allowed disabled:text-slate-400 disabled:hover:bg-white"
                                    >
                                      {flaggingDatabaseId === c.id ? (
                                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                                      ) : (
                                        <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                                      )}
                                      {hasConfirmedFlag ? 'Sudah Ditandai' : 'Daftar Tikus'}
                                    </button>
                                  )}

                                  {c.isActive && !isUser && (
                                    <button
                                      onClick={() => {
                                        setActiveDropdownId(null);
                                        setDropdownPos(null);
                                        handleOpenTakeoutModal(c);
                                      }}
                                      className="w-full px-4 py-2 text-xs font-semibold text-amber-700 hover:bg-amber-50 hover:text-amber-900 transition-colors flex items-center gap-2"
                                    >
                                      <ShieldAlert className="w-3.5 h-3.5 text-amber-500" />
                                      Request Takeout
                                    </button>
                                  )}

                                  {isAdmin && (
                                    <>
                                      <div className="border-t border-slate-100 my-1" />
                                      <button
                                        onClick={() => {
                                          setActiveDropdownId(null);
                                          setDropdownPos(null);
                                          openDeleteConfirm(c);
                                        }}
                                        className="w-full px-4 py-2 text-xs font-semibold text-red-650 hover:bg-red-50 hover:text-red-900 transition-colors flex items-center gap-2"
                                      >
                                        <Trash2 className="w-3.5 h-3.5 text-red-500" />
                                        Delete
                                      </button>
                                    </>
                                  )}
                                </div>
                              </>, document.body
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-4 px-3 text-center">
                        {checkDatabaseCompleteness(c, destination).isIncomplete && (
                          <span
                            className="inline-flex cursor-help text-amber-500 hover:text-amber-600 transition-colors"
                            title={getDatabaseCompletenessTitle(checkDatabaseCompleteness(c, destination))}
                          >
                            <AlertCircle className="w-4 h-4 shrink-0" />
                          </span>
                        )}
                      </td>
                      {destination === 'participant' && <td className="py-4 px-4 text-sm text-slate-600">{indexOfFirstItem + idx}</td>}
                      <td className="py-4 px-4 text-sm font-medium text-slate-600">
                        {organization.groupName || <span className="text-slate-400">-</span>}
                      </td>
                      <td className="py-4 px-4 text-sm font-medium text-slate-650">
                        {organization.brandName || <span className="text-slate-400">-</span>}
                      </td>
                      <td className="py-4 px-4 text-sm font-semibold text-slate-700">
                        {organization.companyName || <span className="text-slate-400">-</span>}
                      </td>
                      <td className="py-4 px-4 text-sm text-slate-500">
                        {c.salutation || '-'}
                      </td>
                      <td className="py-4 px-4 text-sm font-bold text-slate-900 group-hover/row:text-blue-600 transition-colors">
                        {c.firstName || (destination === 'participant' && !c.lastName ? 'Nama belum diisi' : '-')}
                      </td>
                      <td className="py-4 px-4 text-sm font-bold text-slate-900">
                        {c.lastName || '-'}
                      </td>
                      <td className="py-4 px-4 text-sm text-slate-655 font-medium">
                        {c.positionLevel || '-'}
                      </td>
                      <td className="py-4 px-4 text-sm text-slate-600">
                        {c.specialityDivision || '-'}
                      </td>
                      <td className="py-4 px-4 text-sm text-slate-950 font-medium">
                        {c.jobTitle || '-'}
                      </td>
                      <td className="py-4 px-4 text-xs text-slate-600 max-w-[200px] truncate" title={organization.address}>
                        {organization.address || '-'}
                      </td>
                      <td className="py-4 px-4 text-sm font-mono text-slate-600">
                        {organization.officePhone ? (destination === 'participant' ? organization.officePhone : normalizePhone(organization.officePhone)) : '-'}
                      </td>
                      <td className="py-4 px-4 text-sm font-mono text-slate-700">
                        {c.mobilePhone ? (destination === 'participant' ? c.mobilePhone : normalizePhone(c.mobilePhone)) : destination === 'participant' ? <><span>Email saja</span><span className="mt-1 block text-xs text-amber-800">Belum bisa ditelepon</span></> : '-'}
                      </td>
                      {destination !== 'participant' && <td className="py-4 px-4 text-xs font-mono text-slate-600">
                        {getOfficeEmail(c.emails)}
                      </td>}
                      <td className="py-4 px-4 text-xs font-mono text-slate-600">
                        {destination === 'participant' ? Array.from(new Set(c.emails?.map(email => email.email).filter(Boolean))).join(', ') || '-' : getPersonalEmail(c.emails)}
                      </td>
                      <td className="py-4 px-4 text-sm text-slate-600">
                        {organization.industry || '-'}
                      </td>
                      <td className="py-4 px-4 text-sm text-slate-600">
                        {organization.sizeRevenue || '-'}
                      </td>
                      <td className="py-4 px-4 text-sm text-slate-600">
                        {organization.sizeEmployee || '-'}
                      </td>
                      {destination !== 'participant' && <td className="py-4 px-4 text-xs text-slate-600 max-w-[150px] truncate" title={c.company?.companyHardware}>
                        {c.company?.companyHardware || '-'}
                      </td>}
                      {destination !== 'participant' && <td className="py-4 px-4 text-xs">
                        {c.linkedinUrl ? (
                          <a
                            href={c.linkedinUrl}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="text-blue-600 hover:text-blue-500 font-semibold inline-flex items-center gap-1"
                          >
                            LinkedIn <ExternalLink className="w-3 h-3" />
                          </a>
                        ) : '-'}
                      </td>}
                      <td className="py-4 px-4 text-sm text-slate-600">
                        {organization.branchName || '-'}
                      </td>
                      {destination !== 'participant' && <td className="py-4 px-4 text-sm text-slate-600">
                        {office?.city || '-'}
                      </td>}
                      <td className="py-4 px-4 text-sm font-mono text-slate-600">
                        {organization.postalCode || '-'}
                      </td>
                      <td className="py-4 px-4 text-xs">
                        {organization.website ? (
                          <a
                            href={organization.website.startsWith('http') ? organization.website : `https://${organization.website}`}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="text-blue-600 hover:text-blue-500 font-semibold inline-flex items-center gap-1"
                          >
                            Website <ExternalLink className="w-3 h-3" />
                          </a>
                        ) : '-'}
                      </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>

          </div>
          
          {/* Integrated Pagination Footer */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/30 px-6 py-4">
              {/* Left Side: Info */}
              <div className="hidden sm:block">
                <p className="text-xs font-semibold text-slate-500">
                  Showing <span className="font-bold text-slate-800">{indexOfFirstItem}</span> to{' '}
                  <span className="font-bold text-slate-800">
                    {Math.min(indexOfLastItem, totalItems)}
                  </span>{' '}
                  of <span className="font-bold text-slate-800">{totalItems}</span> databases
                </p>
              </div>

              {/* Right Side: Flat Controls */}
              <div className="flex flex-1 sm:flex-initial items-center justify-between sm:justify-end gap-2">
                {/* Previous Button */}
                <button
                  onClick={() => setCurrentPage((prev) => Math.max(prev - 1, 1))}
                  disabled={currentPage === 1}
                  className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-500 hover:text-slate-800 disabled:opacity-40 disabled:hover:bg-white disabled:hover:text-slate-500 transition-all shadow-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:cursor-not-allowed"
                  title="Previous Page"
                >
                  <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
                  </svg>
                </button>

                {/* Page numbers */}
                <div className="flex items-center gap-1">
                  {Array.from({ length: totalPages }).map((_, i) => {
                    const pageNumber = i + 1;
                    if (totalPages > 6 && Math.abs(currentPage - pageNumber) > 2 && pageNumber !== 1 && pageNumber !== totalPages) {
                      if (pageNumber === 2 || pageNumber === totalPages - 1) {
                        return <span key={pageNumber} className="text-xs font-semibold text-slate-400 px-1">...</span>;
                      }
                      return null;
                    }

                    return (
                      <button
                        key={pageNumber}
                        onClick={() => setCurrentPage(pageNumber)}
                        className={`min-w-[28px] h-7 flex items-center justify-center rounded-lg text-xs font-bold transition-all ${
                          currentPage === pageNumber
                            ? 'bg-blue-600 text-white shadow-sm shadow-blue-600/20'
                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 bg-transparent'
                        }`}
                      >
                        {pageNumber}
                      </button>
                    );
                  })}
                </div>

                {/* Next Button */}
                <button
                  onClick={() => setCurrentPage((prev) => Math.min(prev + 1, totalPages))}
                  disabled={currentPage === totalPages}
                  className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-500 hover:text-slate-800 disabled:opacity-40 disabled:hover:bg-white disabled:hover:text-slate-500 transition-all shadow-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:cursor-not-allowed"
                  title="Next Page"
                >
                  <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                  </svg>
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      <details className="rounded-xl border border-slate-200 bg-white p-4">
        <summary className="cursor-pointer text-sm font-semibold text-slate-700">Ringkasan dan grafik database</summary>
        <div className="mt-4"><DatabaseCharts data={databaseAnalytics} loading={loading} onRetry={() => void loadDatabasePage()} /></div>
      </details>
      </div>
      {profileRouteKey && !showDetailModal && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-4 text-sm">
          {!Number.isSafeInteger(profileId) || failedProfileRoute === profileRouteKey
            ? <p role="alert" className="text-red-700">Profil tidak tersedia di database ini.</p>
            : <p role="status" className="text-slate-600">Memuat profil...</p>}
          <button type="button" onClick={handleCloseDetailModal} className="font-semibold text-blue-700 hover:underline">Tutup tautan profil</button>
        </div>
      )}
      <DatabaseDetailModal
        viewDestination={destination}
        isOpen={showDetailModal}
        onClose={handleCloseDetailModal}
        database={detailDatabase!}
        emails={detailDatabaseEmails}
        loadingEmails={loadingDetailDatabaseEmails}
        events={detailEvents}
        loadingEvents={loadingDetailEvents}
        emailsError={detailEmailsError}
        eventsError={detailEventsError}
        onRetry={() => { if (detailDatabase) void handleOpenDetailModal(detailDatabase, detailRouteKey); }}
        canEditInstitution={isAdmin || isManager}
        onInstitutionChange={handleInstitutionChange}
      />

      {/* Add Database Modal */}
      <CreateDatabaseModal
        initialDestination={destination}
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        companies={modalCompanies}
        onCreated={refreshDatabasePage}
      />

      {/* Edit Database Modal */}
      <EditDatabaseModal
        isOpen={isEditModalOpen}
        onClose={() => {
          setIsEditModalOpen(false);
          setEditingDatabase(null);
        }}
        database={editingDatabase!}
        companies={modalCompanies}
        onUpdated={refreshDatabasePage}
      />

      {/* Manage Emails Modal */}
      {selectedDatabase && (
        <EmailModal
          isOpen={isEmailModalOpen}
          onClose={() => { emailRequest.current++; setIsEmailModalOpen(false); setDatabaseEmails([]); }}
          database={selectedDatabase}
          emails={databaseEmails}
          loadingEmails={loadingDatabaseEmails}
          onEmailAdded={async () => {
            const emails = await crmService.getDatabaseEmails(selectedDatabase.id);
            setDatabaseEmails(emails);
            await refreshDatabasePage();
          }}
        />
      )}

      {/* Takeout Modal Overlay */}
      {selectedDatabase && (
        <TakeoutModal
          isOpen={isTakeoutModalOpen}
          onClose={() => setIsTakeoutModalOpen(false)}
          database={selectedDatabase}
          onSubmitSuccess={refreshDatabasePage}
        />
      )}

      {/* Export Configuration Modal Overlay */}
      <ExportConfigModal
        destination={destination}
        isOpen={isExportConfigModalOpen}
        onClose={() => setIsExportConfigModalOpen(false)}
        databases={exportDatabases.length > 0 ? exportDatabases : databases}
        filteredDatabases={exportDatabases.length > 0 ? exportDatabases : filteredDatabases}
        selectedDatabaseIds={selectedDatabaseIds}
        selectedColumns={selectedColumns}
        setSelectedColumns={setSelectedColumns}
        onExportSuccess={(exportedIds) => {
          setSelectedDatabaseIds(exportedIds);
        }}
      />

      {/* Delete Confirmation Modal Overlay */}
      {deletingDatabase && (
        <DeleteConfirmModal
          isOpen={isDeleteConfirmOpen}
          onClose={() => {
            setIsDeleteConfirmOpen(false);
            setDeletingDatabase(null);
          }}
          database={deletingDatabase}
          onConfirmSuccess={refreshDatabasePage}
        />
      )}

      {/* Excel Import Modal Overlay */}
      <ExcelImportModal
        initialDestination={destination}
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        onImportSuccess={() => refreshDatabasePage(true)}
      />
    </div>
  );
}

