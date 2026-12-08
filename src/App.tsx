import { useCallback, useEffect, useState } from 'react';
import type { DashboardOverview, DatasetSummary, PageId } from './types/cloudweave';
import { api } from './services/api';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { OverviewPage } from './pages/OverviewPage';
import { IngestionPage } from './pages/IngestionPage';
import { AnalysisPage } from './pages/AnalysisPage';
import { PassportPage } from './pages/PassportPage';
import { AnomaliesPage } from './pages/AnomaliesPage';
import { DriftPage } from './pages/DriftPage';
import { SourcesPage } from './pages/SourcesPage';
import { SimulatorPage } from './pages/SimulatorPage';

export default function App() {
  const [activePage, setActivePage] = useState<PageId>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [overview, setOverview] = useState<DashboardOverview | null>(null);
  const [datasets, setDatasets] = useState<DatasetSummary[]>([]);
  const [selectedAnalysisId, setSelectedAnalysisId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refreshGlobalData = useCallback(async (preferredAnalysisId?: string) => {
    setLoading(true);
    setError(null);
    try {
      const [ov, dsRes] = await Promise.all([api.getOverview(), api.listDatasets()]);
      setOverview(ov);
      setDatasets(dsRes.datasets);
      setSelectedAnalysisId((prev) => {
        if (preferredAnalysisId && dsRes.datasets.some((d) => d.analysisId === preferredAnalysisId)) {
          return preferredAnalysisId;
        }
        if (prev && dsRes.datasets.some((d) => d.analysisId === prev)) {
          return prev;
        }
        return dsRes.datasets[0]?.analysisId ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach CloudWeave API.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshGlobalData();
  }, [refreshGlobalData]);

  const handleNavigate = (page: PageId, analysisId?: string) => {
    if (analysisId) setSelectedAnalysisId(analysisId);
    setActivePage(page);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleDatasetCreated = async (analysisId: string) => {
    await refreshGlobalData(analysisId);
  };

  const handleDatasetDeleted = async (deletedId: string) => {
    const remaining = datasets.filter((d) => d.analysisId !== deletedId);
    setSelectedAnalysisId(remaining[0]?.analysisId ?? null);
    await refreshGlobalData(remaining[0]?.analysisId);
  };

  return (
    <div className="cw-backdrop min-h-screen text-[#ecf7f0] flex">
      <Sidebar
        activePage={activePage}
        onNavigate={(page) => handleNavigate(page)}
        datasetCount={datasets.length}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0 lg:pl-60">
        <TopBar
          activePage={activePage}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onQuickUpload={() => handleNavigate('ingestion')}
        />

        <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          {activePage === 'overview' && (
            <OverviewPage
              overview={overview}
              loading={loading}
              error={error}
              onRefresh={() => refreshGlobalData()}
              onNavigate={handleNavigate}
            />
          )}

          {activePage === 'ingestion' && (
            <IngestionPage
              onDatasetCreated={handleDatasetCreated}
              onNavigate={handleNavigate}
            />
          )}

          {activePage === 'analysis' && (
            <AnalysisPage
              datasets={datasets}
              selectedId={selectedAnalysisId}
              onSelectDataset={setSelectedAnalysisId}
              onDatasetDeleted={handleDatasetDeleted}
              onNavigate={handleNavigate}
            />
          )}

          {activePage === 'passport' && (
            <PassportPage
              datasets={datasets}
              selectedId={selectedAnalysisId}
              onSelectDataset={setSelectedAnalysisId}
              onNavigate={handleNavigate}
            />
          )}

          {activePage === 'anomalies' && (
            <AnomaliesPage
              datasets={datasets}
              selectedId={selectedAnalysisId}
              onSelectDataset={setSelectedAnalysisId}
              onNavigate={handleNavigate}
            />
          )}

          {activePage === 'drift' && (
            <DriftPage
              datasets={datasets}
              selectedId={selectedAnalysisId}
              onSelectDataset={setSelectedAnalysisId}
              onNavigate={handleNavigate}
            />
          )}

          {activePage === 'sources' && (
            <SourcesPage
              onDatasetCreated={handleDatasetCreated}
              onNavigate={handleNavigate}
            />
          )}

          {activePage === 'simulator' && (
            <SimulatorPage onHistoryUpdated={() => refreshGlobalData()} />
          )}
        </main>
      </div>
    </div>
  );
}
