import React, { useMemo, useState } from 'react';
import { Truck, MapPin, Clock, Weight, Route as RouteIcon, ShieldCheck, AlertTriangle, CloudSun, RefreshCw } from 'lucide-react';
import api from './services/api';
import RouteMap from './components/RouteMap';

const riskStyles = {
  Low:'bg-emerald-100 text-emerald-800', Moderate:'bg-yellow-100 text-yellow-800',
  High:'bg-orange-100 text-orange-800', Severe:'bg-red-100 text-red-800',
  'No Travel':'bg-red-200 text-red-950'
};

function Stat({ icon: Icon, label, value }) {
  return <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
    <div className="flex items-center gap-2 text-slate-500 text-sm"><Icon size={16}/>{label}</div>
    <div className="mt-2 text-2xl font-bold text-slate-900">{value}</div>
  </div>;
}

export default function App() {
  const [form, setForm] = useState({
    origin:'Jalandhar, Punjab, India',
    destination:'New Delhi, India',
    departure_datetime: new Date(Date.now()+3600000).toISOString().slice(0,16),
    load_weight_lb:'36000',
    checkpoint_interval_miles:'25'
  });
  const [result, setResult] = useState(null);
  const [selectedRoute, setSelectedRoute] = useState(null);
  const [forecastOffset, setForecastOffset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const update = e => setForm({ ...form, [e.target.name]:e.target.value });
  const activeRoute = result?.routes?.find(r => r.id === selectedRoute) || result?.routes?.[0];
  const visibleCheckpoints = useMemo(() => {
    if (!activeRoute) return [];
    const first = result?.departure_datetime ? new Date(result.departure_datetime).getTime() : 0;
    return activeRoute.checkpoints.filter(cp => new Date(cp.arrival_time).getTime() <= first + forecastOffset*3600000);
  }, [activeRoute, forecastOffset]);

  async function submit(e) {
    e.preventDefault(); setLoading(true); setError(''); setResult(null);
    try {
      const payload = {
        ...form,
        load_weight_lb:Number(form.load_weight_lb),
        checkpoint_interval_miles:Number(form.checkpoint_interval_miles),
        departure_datetime:new Date(form.departure_datetime).toISOString()
      };
      const response = await api.post('/analyze-route/', payload);
      setResult(response.data);
      setSelectedRoute(response.data.recommended_route_id);
      setForecastOffset(48);
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Could not analyze route.');
    } finally { setLoading(false); }
  }

  return (
    <div className="min-h-screen text-slate-900">
      <header className="bg-slate-950 text-white">
        <div className="mx-auto flex max-w-[1500px] items-center justify-between px-5 py-5">
          <div className="flex items-center gap-3"><div className="rounded-xl bg-blue-500 p-2"><Truck/></div>
            <div><h1 className="text-xl font-bold tracking-tight">RouteGuard</h1><p className="text-xs text-slate-400">Weather-aware truck routing</p></div>
          </div>
          <div className="hidden items-center gap-2 text-sm text-slate-300 md:flex"><ShieldCheck size={17} className="text-emerald-400"/> Weather-informed route planning</div>
        </div>
      </header>

      <main className="mx-auto max-w-[1500px] space-y-6 p-5">
        <section className="grid gap-5 xl:grid-cols-[360px_1fr]">
          <form onSubmit={submit} className="h-fit space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <div><p className="text-xs font-bold uppercase tracking-widest text-blue-600">Trip planner</p><h2 className="mt-1 text-xl font-bold">Plan a safer journey</h2><p className="mt-1 text-sm text-slate-500">Compare route alternatives using weather and cargo weight.</p></div>
            <label className="block text-sm font-medium">Origin<div className="relative mt-1"><MapPin className="absolute left-3 top-3 text-slate-400" size={17}/><input required name="origin" value={form.origin} onChange={update} className="w-full rounded-xl border border-slate-300 py-2.5 pl-10 pr-3 outline-none focus:border-blue-500"/></div></label>
            <label className="block text-sm font-medium">Destination<div className="relative mt-1"><MapPin className="absolute left-3 top-3 text-slate-400" size={17}/><input required name="destination" value={form.destination} onChange={update} className="w-full rounded-xl border border-slate-300 py-2.5 pl-10 pr-3 outline-none focus:border-blue-500"/></div></label>
            <label className="block text-sm font-medium">Departure date and time<input required type="datetime-local" name="departure_datetime" value={form.departure_datetime} onChange={update} className="mt-1 w-full rounded-xl border border-slate-300 p-2.5"/></label>
            <label className="block text-sm font-medium">Load weight (lb)<div className="relative mt-1"><Weight className="absolute left-3 top-3 text-slate-400" size={17}/><input required min="0" type="number" name="load_weight_lb" value={form.load_weight_lb} onChange={update} className="w-full rounded-xl border border-slate-300 py-2.5 pl-10 pr-3"/></div></label>
            <label className="block text-sm font-medium">Weather checkpoint interval<select name="checkpoint_interval_miles" value={form.checkpoint_interval_miles} onChange={update} className="mt-1 w-full rounded-xl border border-slate-300 p-2.5"><option value="10">Every 10 miles</option><option value="25">Every 25 miles</option><option value="50">Every 50 miles</option></select></label>
            <button disabled={loading} className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 font-semibold text-white hover:bg-blue-700 disabled:opacity-60">{loading?<><RefreshCw className="animate-spin" size={18}/> Analyzing routes…</>:<><RouteIcon size={18}/> Analyze routes</>}</button>
            {loading && <p className="text-xs leading-5 text-slate-500">This may take a little while because weather is retrieved for each route checkpoint.</p>}
            {error && <div className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</div>}
          </form>

          <section className="space-y-4">
            {result && activeRoute ? <>
              <div className="grid gap-3 sm:grid-cols-3">
                <Stat icon={RouteIcon} label="Routes returned" value={result.routes_returned}/>
                <Stat icon={ShieldCheck} label="Recommended route" value={`#${result.routes.find(r=>r.id===result.recommended_route_id)?.rank || 1}`}/>
                <Stat icon={Clock} label="Recommended ETA" value={`${activeRoute.duration_hours} hrs`}/>
              </div>
              {result.message && <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">{result.message}</div>}
            </> : <div className="flex min-h-32 items-center rounded-3xl border border-dashed border-slate-300 bg-white p-6 text-slate-500"><div><CloudSun size={28} className="mb-2 text-blue-500"/><p className="font-semibold text-slate-700">Your route analysis will appear here</p><p className="text-sm">Enter your trip details and select Analyze routes.</p></div></div>}
            <div className="h-[520px] overflow-hidden rounded-3xl border border-slate-200 bg-white p-2 shadow-sm">
              {result?.routes?.length ? <RouteMap routes={result.routes} selectedRoute={selectedRoute} forecastOffset={forecastOffset} departureDatetime={result.departure_datetime}/> :
                <div className="flex h-full items-center justify-center rounded-2xl bg-slate-100 text-center text-sm text-slate-500"><div><MapPin size={30} className="mx-auto mb-2"/><p>Map will display route alternatives and weather checkpoints.</p><p className="mt-1 text-xs">Map tiles © OpenStreetMap contributors</p></div></div>}
            </div>
          </section>
        </section>

        {result && <section className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-widest text-blue-600">Route comparison</p><h2 className="text-2xl font-bold">Choose your route</h2><p className="text-sm text-slate-500">Ranked by severe miles, high-risk miles, average risk, then travel time.</p></div>
            <div className="rounded-xl bg-white px-4 py-2 text-sm text-slate-600 shadow-sm">Recommended: <strong className="text-emerald-700">{result.routes.find(r=>r.id===result.recommended_route_id)?.name}</strong></div>
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            {result.routes.map(route => <button key={route.id} onClick={()=>setSelectedRoute(route.id)} className={`rounded-2xl border bg-white p-4 text-left shadow-sm transition ${selectedRoute===route.id?'border-blue-500 ring-2 ring-blue-100':'border-slate-200 hover:border-slate-400'}`}>
              <div className="flex items-center justify-between"><span className="font-bold">{route.name}</span>{route.recommended&&<span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-800">Safest match</span>}</div>
              <div className="mt-4 grid grid-cols-2 gap-3 text-sm"><div><p className="text-slate-500">Distance</p><strong>{route.distance_miles} mi</strong></div><div><p className="text-slate-500">Travel time</p><strong>{route.duration_hours} hrs</strong></div><div><p className="text-slate-500">Severe miles</p><strong className="text-red-700">{route.severe_miles}</strong></div><div><p className="text-slate-500">High miles</p><strong className="text-orange-700">{route.high_miles}</strong></div></div>
              <div className="mt-3 border-t border-slate-100 pt-3 text-xs text-slate-500">Average risk score <strong className="text-slate-800">{route.average_risk_score}/4</strong> · No-travel checkpoints <strong>{route.no_travel_checkpoints}</strong></div>
            </button>)}
          </div>

          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-bold">Weather forecast along selected route</h3><p className="text-sm text-slate-500">Reveal checkpoint forecasts from departure through 48 hours.</p></div><span className="rounded-lg bg-blue-50 px-3 py-1.5 text-sm font-bold text-blue-700">{forecastOffset} hours</span></div>
            <input type="range" min="0" max="48" step="1" value={forecastOffset} onChange={e=>setForecastOffset(Number(e.target.value))} className="mt-5 w-full accent-blue-600"/>
            <div className="flex justify-between text-xs text-slate-400"><span>Departure</span><span>24 hours</span><span>48 hours</span></div>
            <div className="mt-4 flex flex-wrap gap-2 text-xs">{Object.entries({Low:'bg-emerald-500',Moderate:'bg-yellow-400',High:'bg-orange-500',Severe:'bg-red-500','No Travel':'bg-red-950'}).map(([k,v])=><span key={k} className="flex items-center gap-1.5"><i className={`h-2.5 w-2.5 rounded-full ${v}`}/>{k}</span>)}</div>
            <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[720px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="p-3">Mile</th><th className="p-3">Arrival</th><th className="p-3">Wind</th><th className="p-3">Rain</th><th className="p-3">Snow</th><th className="p-3">Risk</th></tr></thead><tbody className="divide-y divide-slate-100">{visibleCheckpoints.map((cp,i)=><tr key={i}><td className="p-3 font-medium">{cp.distance_miles}</td><td className="p-3">{new Date(cp.arrival_time).toLocaleString()}</td><td className="p-3">{cp.wind_mph} mph</td><td className="p-3">{cp.rain_in_hr} in/hr</td><td className="p-3">{cp.snow_in_hr} in/hr</td><td className="p-3"><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${riskStyles[cp.risk]}`}>{cp.risk}</span></td></tr>)}</tbody></table>{visibleCheckpoints.length===0&&<p className="p-5 text-center text-sm text-slate-500">No checkpoint forecast in this time window.</p>}</div>
          </div>
          {activeRoute.no_travel_checkpoints>0&&<div className="flex gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-red-900"><AlertTriangle/><div><strong>Critical weather detected</strong><p className="text-sm">This route has {activeRoute.no_travel_checkpoints} checkpoint(s) classified as No Travel. Do not treat this prototype's recommendation as an operational safety decision.</p></div></div>}
        </section>}
        <footer className="pb-6 text-center text-xs text-slate-400">RouteGuard · OpenStreetMap contributors · OpenRouteService · Open-Meteo · Forecasts are estimates, not operational safety advice.</footer>
      </main>
    </div>
  );
}
