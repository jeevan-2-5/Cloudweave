import { Menu, Upload } from 'lucide-react';
import type { PageId } from '../types/cloudweave';

const PAGE_TITLES: Record<PageId, { section: string; title: string }> = {
  overview: { section: 'Platform', title: 'Overview' },
  ingestion: { section: 'Platform', title: 'Dataset Ingestion' },
  analysis: { section: 'Platform', title: 'Dataset Analysis' },
  sources: { section: 'Platform', title: 'Source Health Monitor' },
  passport: { section: 'Reliability', title: 'Data Reliability Passport' },
  anomalies: { section: 'Reliability', title: 'Explainable Anomalies' },
  drift: { section: 'Reliability', title: 'Data Drift Radar' },
  simulator: { section: 'Reliability', title: 'Pipeline Simulator' },
};

interface TopBarProps {
  activePage: PageId;
  onOpenMobileMenu: () => void;
  onQuickUpload: () => void;
}

export function TopBar({ activePage, onOpenMobileMenu, onQuickUpload }: TopBarProps) {
  const meta = PAGE_TITLES[activePage];

  return (
    <header className="sticky top-0 z-20 h-16 glass-topbar px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="lg:hidden p-2 -ml-1 rounded-lg text-[#9bb8a7] hover:text-[#ecf7f0] hover:bg-emerald-400/10 cursor-pointer shrink-0"
        >
          <Menu className="w-5 h-5" />
        </button>
        <div className="flex items-center gap-2 text-sm min-w-0">
          <span className="text-[#6c8777] hidden sm:inline whitespace-nowrap">
            {meta.section}
          </span>
          <span className="text-[#6c8777] hidden sm:inline" aria-hidden="true">
            /
          </span>
          <span className="font-display font-semibold text-[#ecf7f0] truncate">
            {meta.title}
          </span>
        </div>
      </div>

      <div className="shrink-0">
        <button
          type="button"
          onClick={onQuickUpload}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-emerald-300 cursor-pointer"
        >
          <Upload className="w-4 h-4 shrink-0" />
          <span>Ingest Dataset</span>
        </button>
      </div>
    </header>
  );
}
