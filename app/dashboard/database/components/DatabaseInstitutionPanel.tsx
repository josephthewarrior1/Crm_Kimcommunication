import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { crmService } from '../../../../lib/services/crmService';
import { CompanyListResponse, Database, DatabaseInstitution } from '../../../../lib/types';
import { formatCompanyName } from '../../../../lib/utils/companyName';

const panelClass = 'space-y-3 rounded-xl border border-slate-200 bg-white p-4 sm:p-5';
const actionClass = 'rounded-md border border-slate-200 px-3 py-2 text-xs font-semibold text-blue-700 hover:border-blue-200 hover:bg-blue-50 focus-visible:outline-blue-600 disabled:opacity-50';

function Loading({ children }: { children: string }) {
  return <p role="status" className="flex items-center gap-2 text-sm text-slate-500"><Loader2 aria-hidden="true" className="h-4 w-4 animate-spin text-blue-600" />{children}</p>;
}

export function DatabaseInstitutionPanel({ database, canEdit, onChange }: {
  database: Database;
  canEdit: boolean;
  onChange: (id: number, institution: DatabaseInstitution) => void;
}) {
  const [searchInput, setSearchInput] = useState(database.institutionName ?? '');
  const [search, setSearch] = useState<{ query: string; page: number } | null>(null);
  const [options, setOptions] = useState<CompanyListResponse>();
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [preservePreviousName, setPreservePreviousName] = useState(false);
  const canPreservePreviousName = database.institutionCompanyId == null && !!database.institutionName?.trim();

  function runSearch(query: string, page = 1) {
    setOptions(undefined);
    setFailed(false);
    setPreservePreviousName(false);
    setSearch({ query, page });
  }

  useEffect(() => {
    if (!canEdit || !search) return;
    const controller = new AbortController();
    crmService.getCompaniesList({ search: search.query, page: search.page, size: 10, sortBy: 'name' }, controller.signal)
      .then(data => { if (!controller.signal.aborted) setOptions(data); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [canEdit, search]);

  async function changeInstitution(companyId: number | null, name?: string) {
    const confirmation = companyId === null ? 'Lepaskan tautan ke master instansi ini?'
      : `Tautkan peserta ke ${name} (ID ${companyId})?`;
    if (!window.confirm(confirmation)) return;
    setSaving(true);
    setSaveError('');
    try {
      const keepPreviousName = companyId !== null && canPreservePreviousName && preservePreviousName;
      const institution = await crmService.setDatabaseInstitution(database.id, companyId, keepPreviousName);
      onChange(database.id, institution);
      setSearchInput(institution.institutionName ?? '');
      setSearch(null);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Perubahan instansi gagal disimpan.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={panelClass}>
      <h3 className="text-sm font-semibold text-slate-900">Afiliasi instansi</h3>
      <p aria-live="polite" className="text-sm text-slate-700">
        {database.institutionName || 'Nama instansi belum diisi'}
        {database.institutionCompanyId && <span className="ml-2 rounded bg-blue-50 px-2 py-1 text-xs font-medium text-blue-700">Tertaut ke Companies</span>}
      </p>
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          {!search && <button type="button" disabled={saving} className={actionClass} onClick={() => runSearch(searchInput.trim())}>{database.institutionCompanyId ? 'Ganti instansi' : 'Cari instansi'}</button>}
          {database.institutionCompanyId && <button type="button" disabled={saving} className={actionClass} onClick={() => void changeInstitution(null)}>Lepas tautan instansi</button>}
        </div>
      )}
      {canEdit && search && (
        <div className="space-y-3">
          <form className="flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); runSearch(searchInput.trim()); }}>
            <input type="search" aria-label="Cari master instansi" value={searchInput} onChange={event => setSearchInput(event.target.value)} placeholder="Nama kampus atau instansi" className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm" disabled={saving} />
            <button type="submit" disabled={saving} className={actionClass}>Cari</button>
            <button type="button" disabled={saving} onClick={() => setSearch(null)} className={actionClass}>Batal</button>
          </form>
          {canPreservePreviousName && Boolean(options?.items.length) && (
            <label className="flex items-start gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={preservePreviousName} onChange={event => setPreservePreviousName(event.target.checked)} disabled={saving} className="mt-0.5" />
              <span>Nama lama merujuk ke instansi yang sama <span className="block text-xs text-slate-500">Centang agar file impor lama tetap diterima.</span></span>
            </label>
          )}
          {failed ? (
            <p role="alert" className="text-sm text-amber-800">Daftar instansi gagal dimuat. <button type="button" className="font-semibold underline" onClick={() => runSearch(search.query, search.page)}>Coba lagi</button></p>
          ) : !options ? <Loading>Memuat instansi...</Loading> : !options.items.length ? (
            <p className="text-sm text-slate-500">Tidak ada instansi yang sesuai.</p>
          ) : (
            <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200">
              {options.items.map(company => {
                const name = formatCompanyName(company.name);
                const linked = company.id === database.institutionCompanyId;
                return (
                  <li key={company.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-800">{name}</p>
                      <p className="mt-1 text-xs text-slate-500">{[company.city, company.industry, `ID ${company.id}`].filter(Boolean).join(' · ')}</p>
                    </div>
                    <button type="button" disabled={linked || saving} aria-label={`${linked ? 'Instansi tertaut' : 'Tautkan'} ${name}`} onClick={() => void changeInstitution(company.id, name)} className={actionClass}>{linked ? 'Tertaut' : 'Tautkan'}</button>
                  </li>
                );
              })}
            </ul>
          )}
          {options && options.totalPages > 1 && <nav aria-label="Halaman hasil instansi" className="flex items-center justify-between gap-2 text-xs text-slate-600">
            <button type="button" disabled={saving || search.page === 1} onClick={() => runSearch(search.query, search.page - 1)} className={actionClass}>Sebelumnya</button>
            <span>Halaman {options.page} dari {options.totalPages}</span>
            <button type="button" disabled={saving || search.page >= options.totalPages} onClick={() => runSearch(search.query, search.page + 1)} className={actionClass}>Berikutnya</button>
          </nav>}
        </div>
      )}
      {saving && <Loading>Menyimpan tautan instansi...</Loading>}
      {saveError && <p role="alert" className="text-sm text-red-700">{saveError}</p>}
    </section>
  );
}
