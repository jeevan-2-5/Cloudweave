import type { ComponentType } from 'react';
import {
  Activity,
  AlertTriangle,
  Database,
  FileSearch,
  GitCompareArrows,
  LayoutDashboard,
  ShieldCheck,
  Upload,
  X,
  Workflow,
} from 'lucide-react';
import type { PageId } from '../types/cloudweave';

interface NavItem {
  id: PageId;
  label: string;
  icon: ComponentType<{ className?: string }>;
}

const PLATFORM_NAV: NavItem[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'ingestion', label: 'Ingestion', icon: Upload },
  { id: 'analysis', label: 'Analysis', icon: FileSearch },
  { id: 'sources', label: 'Sources', icon: Activity },
];

const INTELLIGENCE_NAV: NavItem[] = [
  { id: 'passport', label: 'Passport', icon: ShieldCheck },
  { id: 'anomalies', label: 'Anomalies', icon: AlertTriangle },
  { id: 'drift', label: 'Drift Radar', icon: GitCompareArrows },
  { id: 'simulator', label: 'Simulator', icon: Workflow },
];

interface SidebarProps {
  activePage: PageId;
  onNavigate: (page: PageId) => void;
  datasetCount: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  activePage,
  onNavigate,
  datasetCount,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const handleSelect = (id: PageId) => {
    onNavigate(id);
    onCloseMobile();
  };

  const renderGroup = (heading: string, items: NavItem[]) => (
    <div className="space-y-1">
      <p className="px-3 pb-1.5 text-xs font-medium text-[#6c8777]">{heading}</p>
      {items.map((item) => {
        const Icon = item.icon;
        const isActive = activePage === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => handleSelect(item.id)}
            aria-current={isActive ? 'page' : undefined}
            className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-emerald-400 cursor-pointer ${
              isActive
                ? 'bg-emerald-500/14 text-emerald-200 border border-emerald-400/25'
                : 'text-[#9bb8a7] hover:text-[#ecf7f0] hover:bg-emerald-400/[0.06] border border-transparent'
            }`}
          >
            <span className="flex items-center gap-3 min-w-0">
              <Icon
                className={`w-4 h-4 shrink-0 ${
                  isActive ? 'text-emerald-400' : 'text-[#6c8777]'
                }`}
              />
              <span className="truncate">{item.label}</span>
            </span>
            {item.id === 'analysis' && datasetCount > 0 && (
              <span className="font-mono text-xs tabular-nums text-[#6c8777]">
                {datasetCount}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );

  const navContent = (
    <div className="flex flex-col h-full">
      {/* Brand mark */}
      <div className="h-16 px-5 flex items-center justify-between border-b border-emerald-200/[0.08] shrink-0">
        <button
          type="button"
          onClick={() => handleSelect('overview')}
          className="flex items-center gap-2.5 text-left focus-visible:outline-2 focus-visible:outline-emerald-400 rounded-md cursor-pointer"
        >
          <svg
            width="26"
            height="26"
            viewBox="0 0 28 28"
            fill="none"
            aria-hidden="true"
            className="shrink-0"
          >
            <rect
              x="1.5"
              y="1.5"
              width="25"
              height="25"
              rx="6.5"
              fill="rgba(22, 163, 74, 0.14)"
              stroke="rgba(52, 211, 153, 0.45)"
              strokeWidth="1.2"
            />
            <path
              d="M7 11.5C9.5 8.5 13 8.5 15.5 11.5C18 14.5 20.5 14.5 22 11.5"
              stroke="#34d399"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
            <path
              d="M6 16.5C8.5 13.5 11 13.5 13.5 16.5C16 19.5 19.5 19.5 21 16.5"
              stroke="#86efac"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeOpacity="0.8"
            />
          </svg>
          <span className="font-display text-[17px] font-semibold tracking-tight text-[#ecf7f0] whitespace-nowrap">
            CloudWeave
          </span>
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 rounded-md text-[#9bb8a7] hover:text-[#ecf7f0] hover:bg-emerald-400/10 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Navigation groups */}
      <nav aria-label="Main navigation" className="flex-1 overflow-y-auto px-3 py-5 space-y-6">
        {renderGroup('Platform', PLATFORM_NAV)}
        <div className="border-t border-emerald-200/[0.07]" />
        {renderGroup('Reliability', INTELLIGENCE_NAV)}
      </nav>

      {/* Honest runtime footer */}
      <div className="px-4 py-4 border-t border-emerald-200/[0.08] shrink-0">
        <div className="flex items-start gap-2.5 text-xs text-[#6c8777]">
          <Database className="w-3.5 h-3.5 mt-0.5 shrink-0 text-emerald-500/70" />
          <div className="leading-relaxed">
            <p className="text-[#9bb8a7] font-medium">Local storage</p>
            <p>AWS integrations not connected</p>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop fixed sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:fixed lg:inset-y-0 lg:left-0 lg:w-60 glass-sidebar z-30">
        {navContent}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <button
            type="button"
            aria-label="Dismiss navigation backdrop"
            onClick={onCloseMobile}
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
          />
          <aside className="relative w-64 max-w-[82vw] h-full glass-sidebar z-10 shadow-2xl">
            {navContent}
          </aside>
        </div>
      )}
    </>
  );
}
