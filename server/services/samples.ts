export interface SampleDatasetSpec {
  key: string;
  label: string;
  description: string;
  filename: string;
  format: 'csv' | 'json';
  buildContent: () => string;
}

function makeWeatherCsv(opts: {
  startDate: string;
  tempBase: number;
  humidityBase: number;
  pressureBase: number;
  windBase: number;
  conditions: string[];
  injectAnomalies?: boolean;
  injectMissing?: boolean;
}): string {
  const header =
    'record_id,observed_at,station,temperature_c,humidity_pct,pressure_hpa,wind_kmh,condition';
  const lines = [header];
  const start = Date.parse(`${opts.startDate}T00:00:00Z`);

  for (let i = 0; i < 60; i++) {
    const id = i + 1;
    const ts = new Date(start + i * 3600 * 1000).toISOString().slice(0, 16) + 'Z';
    const hourWave = Math.sin((i % 24) * (Math.PI / 12));
    const micro = Math.cos(i * 1.7) * 0.9;
    let temp = opts.tempBase + hourWave * 3.8 + micro;
    let humidity = opts.humidityBase - hourWave * 8.5 + Math.sin(i * 1.3) * 2.5;
    let pressure = opts.pressureBase + Math.sin(i * 0.25) * 2.4;
    let wind = Math.max(2, opts.windBase + Math.cos(i * 0.7) * 3.2);
    const station = i % 3 === 0 ? 'north_ridge' : i % 3 === 1 ? 'harbor_pier' : 'valley_core';
    const condition = opts.conditions[i % opts.conditions.length];

    if (opts.injectAnomalies) {
      if (i === 14) {
        temp = opts.tempBase + 26.5;
        humidity = 11.2;
      } else if (i === 29) {
        pressure = 958.4;
        wind = 96.5;
      } else if (i === 43) {
        temp = opts.tempBase - 21.8;
        humidity = 98.4;
      } else if (i === 52) {
        wind = 108.2;
        pressure = 964.1;
      }
    }

    const tempStr = opts.injectMissing && i === 21 ? '' : temp.toFixed(1);
    const humStr = opts.injectMissing && i === 37 ? 'NA' : Math.min(100, Math.max(5, humidity)).toFixed(1);

    lines.push(
      `${id},${ts},${station},${tempStr},${humStr},${pressure.toFixed(1)},${wind.toFixed(1)},${condition}`,
    );
  }
  return lines.join('\n');
}

function makeNoisySensorsCsv(): string {
  const header =
    'sensor_id,captured_at,zone,voltage_v,vibration_mm,thermal_c,rpm,status';
  const lines = [header];
  const base = Date.parse('2026-08-10T08:00:00Z');

  for (let i = 0; i < 42; i++) {
    const id = `SN-${1001 + i}`;
    const ts = new Date(base + i * 600 * 1000).toISOString();
    const zone = i % 2 === 0 ? 'sector_a' : 'sector_b';
    const voltage = (230 + Math.sin(i * 0.6) * 2.4).toFixed(2);
    const vibration = (1.8 + Math.cos(i * 0.9) * 0.35).toFixed(2);
    const thermal = (46 + Math.sin(i * 0.4) * 3.1).toFixed(1);
    const rpm = Math.round(1480 + Math.cos(i * 0.5) * 22);
    const status = 'nominal';

    if (i === 7) {
      // Excessive missingness (>50%) -> rejected
      lines.push(`${id},${ts},,,,, ,`);
      continue;
    }
    if (i === 19) {
      // Invalid non-numeric string in numeric column -> rejected
      lines.push(`${id},${ts},${zone},ERR_FAULT,${vibration},${thermal},${rpm},fault`);
      continue;
    }
    if (i === 28) {
      // Partial missing value (accepted, impacts completeness)
      lines.push(`${id},${ts},${zone},${voltage},,${thermal},${rpm},${status}`);
      continue;
    }
    if (i === 33) {
      // Genuine anomaly spike -> review required
      lines.push(`${id},${ts},${zone},268.40,9.85,94.6,2190,warning`);
      continue;
    }
    if (i === 38) {
      // Invalid numeric string -> rejected
      lines.push(`${id},${ts},${zone},${voltage},corrupt,${thermal},${rpm},fault`);
      continue;
    }

    const row = `${id},${ts},${zone},${voltage},${vibration},${thermal},${rpm},${status}`;
    lines.push(row);

    // Inject 3 exact duplicate rows -> rejected as duplicates
    if (i === 5 || i === 15 || i === 24) {
      lines.push(row);
    }
  }
  return lines.join('\n');
}

function makeEnergyGridJson(): string {
  const records = [];
  const start = Date.parse('2026-09-01T00:00:00Z');
  for (let i = 0; i < 45; i++) {
    const hour = i % 24;
    const loadWave = Math.sin((hour - 6) * (Math.PI / 12));
    let loadMw = 420 + loadWave * 85 + Math.cos(i * 1.1) * 12;
    let frequencyHz = 60.0 + Math.sin(i * 0.8) * 0.03;
    let renewablePct = 38 + Math.max(0, loadWave) * 18;
    const region = i % 3 === 0 ? 'west_coastal' : i % 3 === 1 ? 'central_plains' : 'north_hydro';

    if (i === 18) {
      loadMw = 892.4;
      frequencyHz = 58.62;
    } else if (i === 36) {
      loadMw = 112.5;
      renewablePct = 94.2;
    }

    records.push({
      reading_id: i + 1,
      interval_utc: new Date(start + i * 3600 * 1000).toISOString(),
      region,
      load_mw: Number(loadMw.toFixed(2)),
      frequency_hz: Number(frequencyHz.toFixed(3)),
      renewable_share_pct: Number(renewablePct.toFixed(1)),
      transformer_temp_c: Number((52 + (loadMw - 400) * 0.045).toFixed(1)),
    });
  }
  return JSON.stringify({ dataset: 'regional_substation_telemetry', records }, null, 2);
}

function makeTextOnlyCsv(): string {
  const header = 'ticket_id,created_at,queue,priority,resolution_note';
  const rows = [
    header,
    'TCK-101,2026-10-01,billing,low,Updated invoice billing contact address',
    'TCK-102,2026-10-01,ingestion,high,Re-ran delayed partner CSV feed after timeout',
    'TCK-103,2026-10-02,schema,medium,Approved optional humidity unit column addition',
    'TCK-104,2026-10-02,billing,low,Clarified monthly storage retention window',
    'TCK-105,2026-10-03,access,medium,Rotated read-only analytics service token',
    'TCK-106,2026-10-03,ingestion,high,Investigated upstream 503 response window',
    'TCK-107,2026-10-04,schema,low,Documented ISO-8601 UTC timestamp convention',
    'TCK-108,2026-10-04,access,medium,Added analyst group to processed bucket policy',
    'TCK-109,2026-10-05,ingestion,medium,Verified deduplication checksum behavior',
    'TCK-110,2026-10-05,billing,low,Exported annual compliance summary report',
    'TCK-111,2026-10-06,schema,high,Flagged unexpected mixed string values in telemetry',
    'TCK-112,2026-10-06,access,low,Confirmed audit trail logging destination',
    'TCK-113,2026-10-07,ingestion,medium,Configured retry backoff multiplier to 2x',
    'TCK-114,2026-10-07,schema,low,Validated baseline archive compatibility rules',
  ];
  return rows.join('\n');
}

export const SAMPLE_DATASETS: SampleDatasetSpec[] = [
  {
    key: 'weather-spring-baseline',
    label: 'Weather Baseline (CSV)',
    description: '60 clean hourly weather rows (avg 18.5°C). Upload first to anchor Drift Radar.',
    filename: 'weather_spring_baseline.csv',
    format: 'csv',
    buildContent: () =>
      makeWeatherCsv({
        startDate: '2026-04-12',
        tempBase: 18.5,
        humidityBase: 64.0,
        pressureBase: 1015.2,
        windBase: 11.4,
        conditions: ['clear', 'partly_cloudy', 'partly_cloudy', 'overcast', 'light_rain'],
      }),
  },
  {
    key: 'weather-summer-drift',
    label: 'Weather Drift + Anomalies (CSV)',
    description: 'Compatible 60-row batch shifted to 34°C with 4 sensor spikes for Drift & ML tests.',
    filename: 'weather_summer_shifted.csv',
    format: 'csv',
    buildContent: () =>
      makeWeatherCsv({
        startDate: '2026-07-18',
        tempBase: 34.2,
        humidityBase: 36.5,
        pressureBase: 1007.8,
        windBase: 19.6,
        conditions: ['clear', 'clear', 'heat_haze', 'dry_wind', 'clear'],
        injectAnomalies: true,
        injectMissing: true,
      }),
  },
  {
    key: 'sensors-noisy',
    label: 'Noisy IoT Sensors (CSV)',
    description: 'Contains duplicates, missing rows, invalid numeric strings, and a thermal spike.',
    filename: 'iot_sensors_noisy.csv',
    format: 'csv',
    buildContent: makeNoisySensorsCsv,
  },
  {
    key: 'energy-grid-json',
    label: 'Energy Substation (JSON)',
    description: '45 structured JSON records with two grid frequency / load anomalies.',
    filename: 'energy_grid_telemetry.json',
    format: 'json',
    buildContent: makeEnergyGridJson,
  },
  {
    key: 'support-notes-text',
    label: 'Text-Only Tickets (CSV)',
    description: 'No eligible numeric columns — verifies graceful ML skip without failing validation.',
    filename: 'support_tickets_text_only.csv',
    format: 'csv',
    buildContent: makeTextOnlyCsv,
  },
];
