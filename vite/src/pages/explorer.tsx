import { useEffect, useMemo, useRef, useState } from 'react'
import { ComposableMap, Geography, Geographies } from 'react-simple-maps'
import statesGeoUrl from 'us-atlas/states-10m.json?url'
import { fetchok, renderDate } from '../lib/utils'

interface StateSummary {
  id: string
  reports_count: number
  last_reported: string | null
}

interface Industry {
  id: number
  title: string
}

interface CompanySummary {
  id: string
  name: string
  aliases: string[]
  states: string[]
  naics: Industry[]
  reports_count: number
  last_reported: string | null
  last_report_state: string | null
  employees_sum: number
  states_count: number
}

interface ReportSummary {
  id: string
  state: string
  reported: string
  employees: number | null
  action: string | null
}

interface ExplorerLoaderData {
  states: StateSummary[]
  industries: Industry[]
}

const stateCodes: Record<string, string> = {
  Alabama: 'AL',
  Alaska: 'AK',
  Arizona: 'AZ',
  Arkansas: 'AR',
  California: 'CA',
  Colorado: 'CO',
  Connecticut: 'CT',
  Delaware: 'DE',
  'District of Columbia': 'DC',
  Florida: 'FL',
  Georgia: 'GA',
  Hawaii: 'HI',
  Idaho: 'ID',
  Illinois: 'IL',
  Indiana: 'IN',
  Iowa: 'IA',
  Kansas: 'KS',
  Kentucky: 'KY',
  Louisiana: 'LA',
  Maine: 'ME',
  Maryland: 'MD',
  Massachusetts: 'MA',
  Michigan: 'MI',
  Minnesota: 'MN',
  Mississippi: 'MS',
  Missouri: 'MO',
  Montana: 'MT',
  Nebraska: 'NE',
  Nevada: 'NV',
  'New Hampshire': 'NH',
  'New Jersey': 'NJ',
  'New Mexico': 'NM',
  'New York': 'NY',
  'North Carolina': 'NC',
  'North Dakota': 'ND',
  Ohio: 'OH',
  Oklahoma: 'OK',
  Oregon: 'OR',
  Pennsylvania: 'PA',
  'Rhode Island': 'RI',
  'South Carolina': 'SC',
  'South Dakota': 'SD',
  Tennessee: 'TN',
  Texas: 'TX',
  Utah: 'UT',
  Vermont: 'VT',
  Virginia: 'VA',
  Washington: 'WA',
  'West Virginia': 'WV',
  Wisconsin: 'WI',
  Wyoming: 'WY',
}

const mapColors = ['#dbeafe', '#93c5fd', '#60a5fa', '#2563eb', '#1e3a8a']
const numberFormat = new Intl.NumberFormat()

export async function clientLoader(): Promise<ExplorerLoaderData> {
  const [statesResponse, industriesResponse] = await Promise.all([
    fetchok('/api/v0/states?limit=100'),
    fetchok('/api/v0/naics?depth_max=0&limit=100'),
  ])
  const [states, industries] = await Promise.all([
    statesResponse.json(),
    industriesResponse.json(),
  ])
  return { states, industries }
}

export default function Explorer({
  loaderData,
}: {
  loaderData: ExplorerLoaderData
}) {
  const [metric, setMetric] = useState<'reports' | 'recency'>('reports')
  const [selectedState, setSelectedState] = useState<string | null>(null)
  const [companyText, setCompanyText] = useState('')
  const [industryId, setIndustryId] = useState('')
  const [minimumEmployees, setMinimumEmployees] = useState('')
  const [sort, setSort] = useState('-employees_sum')
  const [appliedFilters, setAppliedFilters] = useState({
    text: '',
    industryId: '',
    minimumEmployees: '',
  })
  const [companies, setCompanies] = useState<CompanySummary[]>([])
  const [companyCount, setCompanyCount] = useState(0)
  const [companyOffset, setCompanyOffset] = useState(0)
  const [companyBusy, setCompanyBusy] = useState(true)
  const [companyError, setCompanyError] = useState('')
  const [selectedCompanyId, setSelectedCompanyId] = useState<string | null>(null)
  const requestVersion = useRef(0)

  const statesByCode = useMemo(
    () => new Map(loaderData.states.map(state => [state.id, state])),
    [loaderData.states],
  )
  const maxReports = Math.max(
    1,
    ...loaderData.states.map(state => state.reports_count),
  )
  const reportDates = loaderData.states
    .map(state => Date.parse(state.last_reported || ''))
    .filter(Number.isFinite)
  const oldestReport = Math.min(...reportDates)
  const newestReport = Math.max(...reportDates)
  const totalReports = loaderData.states.reduce(
    (total, state) => total + state.reports_count,
    0,
  )
  const activeStateCount = loaderData.states.filter(
    state => state.reports_count > 0,
  ).length
  const latestState = loaderData.states.reduce<StateSummary | null>(
    (latest, state) => (
      !state.last_reported ||
      (latest?.last_reported && state.last_reported <= latest.last_reported)
        ? latest
        : state
    ),
    null,
  )

  useEffect(() => {
    const version = ++requestVersion.current

    async function loadCompanies() {
      setCompanyBusy(true)
      setCompanyError('')
      const params = new URLSearchParams({
        limit: '25',
        offset: '0',
        order: sort,
      })
      if (selectedState) {
        params.set('state', selectedState)
      }
      if (appliedFilters.text) {
        params.set('text', appliedFilters.text)
      }
      if (appliedFilters.industryId) {
        params.set('naics', appliedFilters.industryId)
      }
      if (appliedFilters.minimumEmployees) {
        params.set('employees_sum_min', appliedFilters.minimumEmployees)
      }
      try {
        const response = await fetchok(`/api/v0/companies?${params}`)
        const data: CompanySummary[] = await response.json()
        if (version !== requestVersion.current) {
          return
        }
        setCompanies(data)
        setCompanyCount(Number(response.headers.get('count') || data.length))
        setCompanyOffset(data.length)
      } catch (error) {
        if (version === requestVersion.current) {
          setCompanyError(errorMessage(error))
        }
      } finally {
        if (version === requestVersion.current) {
          setCompanyBusy(false)
        }
      }
    }

    void loadCompanies()
    return () => {
      if (version === requestVersion.current) {
        requestVersion.current++
      }
    }
  }, [appliedFilters, selectedState, sort])

  function toggleState(code: string) {
    setSelectedState(current => current === code ? null : code)
  }

  function colorForState(state: StateSummary | undefined) {
    if (!state || state.reports_count === 0) {
      return '#263244'
    }
    let score: number
    if (metric === 'reports') {
      score = Math.log1p(state.reports_count) / Math.log1p(maxReports)
    } else {
      const date = Date.parse(state.last_reported || '')
      if (!Number.isFinite(date)) {
        return '#263244'
      }
      score = newestReport === oldestReport
        ? 1
        : (date - oldestReport) / (newestReport - oldestReport)
    }
    const index = Math.min(
      mapColors.length - 1,
      Math.floor(Math.max(0, Math.min(0.999, score)) * mapColors.length),
    )
    return mapColors[index]
  }

  async function loadMoreCompanies() {
    const version = requestVersion.current
    setCompanyBusy(true)
    setCompanyError('')
    const params = new URLSearchParams({
      limit: '25',
      offset: String(companyOffset),
      order: sort,
    })
    if (selectedState) {
      params.set('state', selectedState)
    }
    if (appliedFilters.text) {
      params.set('text', appliedFilters.text)
    }
    if (appliedFilters.industryId) {
      params.set('naics', appliedFilters.industryId)
    }
    if (appliedFilters.minimumEmployees) {
      params.set('employees_sum_min', appliedFilters.minimumEmployees)
    }
    try {
      const response = await fetchok(`/api/v0/companies?${params}`)
      const data: CompanySummary[] = await response.json()
      if (version === requestVersion.current) {
        setCompanies(current => [...current, ...data])
        setCompanyOffset(current => current + data.length)
      }
    } catch (error) {
      if (version === requestVersion.current) {
        setCompanyError(errorMessage(error))
      }
    } finally {
      if (version === requestVersion.current) {
        setCompanyBusy(false)
      }
    }
  }

  function applyCompanyFilters(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setAppliedFilters({
      text: companyText.trim(),
      industryId,
      minimumEmployees,
    })
  }

  const selectedStateData = selectedState
    ? statesByCode.get(selectedState)
    : undefined
  const latestDate = latestState?.last_reported
    ? renderDate(latestState.last_reported)
    : '—'

  return (
    <main className="warn-explorer">
      <div className="d-flex justify-content-between align-items-end flex-wrap gap-3">
        <div>
          <h1>WARN Explorer</h1>
          <p className="text-body-secondary mb-3">
            Explore report activity by state and browse company histories.
          </p>
        </div>
        <span className="small text-body-secondary">
          State figures are all-time totals from the current API.
        </span>
      </div>

      <div className="row g-3 mb-3">
        <MetricCard label="Reports" value={numberFormat.format(totalReports)} />
        <MetricCard label="States with reports" value={numberFormat.format(activeStateCount)} />
        <MetricCard
          label="Most recent report"
          value={latestDate}
          detail={latestState?.id}
        />
      </div>

      <div className="row g-4">
        <section className="col-xl-8">
          <div className="card h-100">
            <div className="card-body">
              <div className="d-flex justify-content-between align-items-start flex-wrap gap-3">
                <div>
                  <h2 className="h4 mt-0">Reports across the U.S.</h2>
                  <p className="text-body-secondary">
                    Select a state to filter the company explorer.
                  </p>
                </div>
                <label className="small">
                  Map color
                  <select
                    className="form-select form-select-sm mt-1"
                    value={metric}
                    onChange={event => setMetric(
                      event.target.value === 'recency' ? 'recency' : 'reports',
                    )}
                  >
                    <option value="reports">Report count</option>
                    <option value="recency">Latest report date</option>
                  </select>
                </label>
              </div>

              <ComposableMap
                className="explorer-map"
                width={800}
                height={500}
                projection="geoAlbersUsa"
                projectionConfig={{ scale: 950 }}
                aria-label="United States map colored by WARN report activity"
              >
                <Geographies geography={statesGeoUrl}>
                  {({ geographies }) => geographies.map(geography => {
                    const name = String(geography.properties?.name || '')
                    const code = stateCodes[name]
                    if (!code) {
                      return null
                    }
                    const state = statesByCode.get(code)
                    const details = state
                      ? `${numberFormat.format(state.reports_count)} reports; latest ${renderDate(state.last_reported)}`
                      : 'No report summary available'
                    return (
                      <Geography
                        key={geography.rsmKey}
                        geography={geography}
                        className="explorer-map-state"
                        fill={colorForState(state)}
                        stroke={selectedState === code ? '#f8fafc' : '#64748b'}
                        strokeWidth={selectedState === code ? 2.2 : 0.8}
                        role="button"
                        tabIndex={0}
                        aria-label={`${name} (${code}), ${details}`}
                        aria-pressed={selectedState === code}
                        onClick={() => toggleState(code)}
                        onKeyDown={event => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            toggleState(code)
                          }
                        }}
                      />
                    )
                  })}
                </Geographies>
              </ComposableMap>

              <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 small text-body-secondary">
                <span>{metric === 'reports' ? 'Fewer reports' : 'Older report'}</span>
                <span className="d-flex gap-1" aria-hidden="true">
                  {mapColors.map(color => (
                    <span
                      key={color}
                      className="explorer-legend-swatch"
                      style={{ backgroundColor: color }}
                    />
                  ))}
                </span>
                <span>{metric === 'reports' ? 'More reports' : 'More recent'}</span>
              </div>
              <p className="small text-body-secondary mb-0 mt-2">
                State totals are not adjusted by the company or industry filters.
              </p>
            </div>
          </div>
        </section>

        <aside className="col-xl-4">
          <div className="card h-100">
            <div className="card-body">
              <h2 className="h4 mt-0">
                {selectedState ? `${selectedState} overview` : 'State overview'}
              </h2>
              {selectedState ? (
                <>
                  <p className="text-body-secondary">
                    {selectedStateData
                      ? `Summary for ${selectedState}. Click the state again to clear the selection.`
                      : `No summary is currently available for ${selectedState}.`}
                  </p>
                  <div className="row g-3">
                    <div className="col-6">
                      <div className="explorer-stat">
                        <span>Reports</span>
                        <strong>{numberFormat.format(selectedStateData?.reports_count || 0)}</strong>
                      </div>
                    </div>
                    <div className="col-6">
                      <div className="explorer-stat">
                        <span>Latest report</span>
                        <strong>{renderDate(selectedStateData?.last_reported) || '—'}</strong>
                      </div>
                    </div>
                  </div>
                  <button
                    className="btn btn-sm btn-outline-secondary mt-3"
                    onClick={() => setSelectedState(null)}
                  >
                    Clear state
                  </button>
                </>
              ) : (
                <p className="text-body-secondary">
                  Choose a state on the map to see its report total and latest notice.
                </p>
              )}
              <hr />
              <h3 className="h6">How to read this map</h3>
              <p className="small text-body-secondary mb-0">
                The report-count scale is logarithmic so states with fewer notices
                remain visible. Employee totals are not available by state in the
                current API.
              </p>
            </div>
          </div>
        </aside>
      </div>

      <section className="card mt-4">
        <div className="card-body">
          <div className="d-flex justify-content-between align-items-start flex-wrap gap-3">
            <div>
              <h2 className="h4 mt-0">Company Explorer</h2>
              <p className="text-body-secondary">
                {selectedState
                  ? `Companies with reports in ${selectedState}.`
                  : 'Search companies and narrow results by industry or state.'}
              </p>
            </div>
            {selectedState && (
              <button
                className="btn btn-sm btn-outline-secondary"
                onClick={() => setSelectedState(null)}
              >
                Show all states
              </button>
            )}
          </div>

          <form className="row g-3 align-items-end mb-4" onSubmit={applyCompanyFilters}>
            <div className="col-md-4">
              <label className="form-label" htmlFor="explorer-company">
                Company
              </label>
              <input
                id="explorer-company"
                className="form-control"
                value={companyText}
                onChange={event => setCompanyText(event.target.value)}
                placeholder="Search company names"
              />
            </div>
            <div className="col-md-4">
              <label className="form-label" htmlFor="explorer-industry">
                Industry
              </label>
              <select
                id="explorer-industry"
                className="form-select"
                value={industryId}
                onChange={event => setIndustryId(event.target.value)}
              >
                <option value="">All industries</option>
                {loaderData.industries.map(industry => (
                  <option key={industry.id} value={industry.id}>
                    {industry.id} — {industry.title}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-md-2">
              <label className="form-label" htmlFor="explorer-employees">
                Reported employees
              </label>
              <input
                id="explorer-employees"
                className="form-control"
                type="number"
                min="0"
                value={minimumEmployees}
                onChange={event => setMinimumEmployees(event.target.value)}
              />
            </div>
            <div className="col-md-2">
              <label className="form-label" htmlFor="explorer-sort">
                Sort by
              </label>
              <select
                id="explorer-sort"
                className="form-select"
                value={sort}
                onChange={event => setSort(event.target.value)}
              >
                <option value="-employees_sum">Employees (sum)</option>
                <option value="-reports_count">Report count</option>
                <option value="-last_reported">Latest report</option>
              </select>
            </div>
            <div className="col-12 d-flex gap-2">
              <button className="btn btn-primary" type="submit">
                Apply filters
              </button>
              <button
                className="btn btn-outline-secondary"
                type="button"
                onClick={() => {
                  setCompanyText('')
                  setIndustryId('')
                  setMinimumEmployees('')
                  setAppliedFilters({
                    text: '',
                    industryId: '',
                    minimumEmployees: '',
                  })
                }}
              >
                Clear filters
              </button>
            </div>
          </form>

          {companyError && <div className="alert alert-danger">{companyError}</div>}
          <div className="d-flex justify-content-between align-items-center mb-2">
            <span className="small text-body-secondary">
              {companyBusy && companies.length === 0
                ? 'Loading companies…'
                : `${numberFormat.format(companyCount)} companies`}
            </span>
            <span className="small text-body-secondary">
              Employee totals may count the same workers across multiple notices.
            </span>
          </div>
          <div className="table-responsive">
            <table className="table table-striped align-middle">
              <thead>
                <tr>
                  <th scope="col">Company</th>
                  <th scope="col">Reports</th>
                  <th scope="col">Employees*</th>
                  <th scope="col">States</th>
                  <th scope="col">Latest report</th>
                </tr>
              </thead>
              <tbody>
                {companies.map(company => (
                  <tr
                    key={company.id}
                    className="explorer-company-row"
                  >
                    <th scope="row">
                      <button
                        className="btn btn-link p-0 text-start"
                        onClick={() => setSelectedCompanyId(company.id)}
                      >
                        {company.name}
                      </button>
                    </th>
                    <td>{numberFormat.format(company.reports_count)}</td>
                    <td>{numberFormat.format(company.employees_sum)}</td>
                    <td>{company.states_count}</td>
                    <td>{renderDate(company.last_reported)}</td>
                  </tr>
                ))}
                {!companyBusy && !companyError && companies.length === 0 && (
                  <tr>
                    <td colSpan={5} className="text-center text-body-secondary">
                      No companies match these filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {companies.length < companyCount && (
            <button
              className="btn btn-outline-primary"
              disabled={companyBusy}
              onClick={() => void loadMoreCompanies()}
            >
              {companyBusy ? 'Loading…' : 'Load more'}
            </button>
          )}
        </div>
      </section>

      {selectedCompanyId && (
        <CompanyDetailPanel
          key={selectedCompanyId}
          id={selectedCompanyId}
          onClose={() => setSelectedCompanyId(null)}
        />
      )}
    </main>
  )
}

function MetricCard({
  label,
  value,
  detail,
}: {
  label: string
  value: string
  detail?: string
}) {
  return (
    <div className="col-md-4">
      <div className="card h-100">
        <div className="card-body">
          <div className="small text-body-secondary">{label}</div>
          <div className="fs-4 fw-semibold">{value}</div>
          {detail && <div className="small text-body-secondary">{detail}</div>}
        </div>
      </div>
    </div>
  )
}

function CompanyDetailPanel({
  id,
  onClose,
}: {
  id: string
  onClose: () => void
}) {
  const [company, setCompany] = useState<CompanySummary | null>(null)
  const [reports, setReports] = useState<ReportSummary[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)

  useEffect(() => {
    let active = true
    async function load() {
      setBusy(true)
      setError('')
      const params = new URLSearchParams({
        company_id: id,
        limit: '10',
        order: '-reported',
      })
      try {
        const [companyResponse, reportsResponse] = await Promise.all([
          fetchok(`/api/v0/companies/${encodeURIComponent(id)}`),
          fetchok(`/api/v0/reports?${params}`),
        ])
        const [companyData, reportData] = await Promise.all([
          companyResponse.json(),
          reportsResponse.json(),
        ])
        if (active) {
          setCompany(companyData)
          setReports(reportData)
        }
      } catch (error) {
        if (active) {
          setError(errorMessage(error))
        }
      } finally {
        if (active) {
          setBusy(false)
        }
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [id])

  return (
    <section className="card mt-4" aria-live="polite">
      <div className="card-body">
        <div className="d-flex justify-content-between align-items-start">
          <div>
            <h2 className="h4 mt-0">{company?.name || 'Company details'}</h2>
            {company && (
              <p className="text-body-secondary">
                {company.states.join(', ')} · {company.naics.map(item => item.title).join(', ')}
              </p>
            )}
          </div>
          <button className="btn btn-sm btn-outline-secondary" onClick={onClose}>
            Close
          </button>
        </div>
        {busy && <p className="text-body-secondary">Loading company history…</p>}
        {error && <div className="alert alert-danger">{error}</div>}
        {company && (
          <>
            <div className="row g-3 mb-3">
              <MetricCard
                label="Reports"
                value={numberFormat.format(company.reports_count)}
              />
              <MetricCard
                label="Reported employees*"
                value={numberFormat.format(company.employees_sum)}
              />
              <MetricCard
                label="Last reported"
                value={renderDate(company.last_reported) || '—'}
                detail={company.last_report_state || ''}
              />
            </div>
            {company.aliases.length > 0 && (
              <p>
                <strong>Also reported as:</strong> {company.aliases.join(', ')}
              </p>
            )}
            <h3 className="h5">Recent notices</h3>
            {reports.length ? (
              <ul className="list-group">
                {reports.map(report => (
                  <li
                    key={report.id}
                    className="list-group-item d-flex justify-content-between flex-wrap gap-2"
                  >
                    <a href={`/r/${report.id}`}>
                      {renderDate(report.reported)} · {report.state}
                    </a>
                    <span>
                      {report.employees == null
                        ? 'Employee count not reported'
                        : `${numberFormat.format(report.employees)} employees`}
                      {report.action ? ` · ${report.action}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              !busy && <p className="text-body-secondary">No report history found.</p>
            )}
          </>
        )}
        <p className="small text-body-secondary mt-3 mb-0">
          * Reported employee totals can overlap across notices.
        </p>
      </div>
    </section>
  )
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}
