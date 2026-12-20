import { useState } from "react";
import { widgets, sports } from "@/lib/widgetPreferences";

function List({ labels, order, hidden, setOrder, setHidden }) {
  function move(index, step) {
    const next = [...order];
    [next[index], next[index + step]] = [next[index + step], next[index]];
    setOrder(next);
  }
  return order.map((id, index) => (
    <div key={id} className="flex items-center gap-2 border-b border-white/10 py-1">
      <label className="flex min-w-0 flex-1 items-center gap-2">
        <input type="checkbox" checked={!hidden.includes(id)} onChange={(e) => setHidden(e.target.checked ? hidden.filter((item) => item !== id) : [...hidden, id])} />
        {labels[id]}
      </label>
      <button type="button" className="min-h-9 min-w-8 disabled:opacity-30" disabled={!index} aria-label={"Monter " + labels[id]} onClick={() => move(index, -1)}>↑</button>
      <button type="button" className="min-h-9 min-w-8 disabled:opacity-30" disabled={index === order.length - 1} aria-label={"Descendre " + labels[id]} onClick={() => move(index, 1)}>↓</button>
    </div>
  ));
}

export default function WidgetPreferences({ preferences, onClose, initialTab = "widgets" }) {
  const [tab, setTab] = useState(initialTab);
  const [widgetOrder, setWidgetOrder] = useState(preferences.widgetOrder);
  const [sportOrder, setSportOrder] = useState(preferences.sportOrder);
  const [widgetsHidden, setWidgetsHidden] = useState(preferences.widgetsHidden);
  const [sportsHidden, setSportsHidden] = useState(preferences.sportsHidden);
  const [rotate, setRotate] = useState(preferences.state.smart_rotate !== false);
  async function submit(event) {
    event.preventDefault();
    try {
      await preferences.save({ widget_order: widgetOrder, sports_order: sportOrder, widgets_hidden: widgetsHidden, sports_hidden: sportsHidden, smart_rotate: rotate });
      onClose();
    } catch {}
  }
  return <div className="fixed inset-0 z-[100] grid place-items-center bg-black/80 px-4 pt-safe pb-safe">
    <form role="dialog" aria-modal="true" aria-label="Personnaliser les widgets" onSubmit={submit} className="flex max-h-[75dvh] w-full max-w-sm flex-col gap-3 overflow-y-auto rounded-2xl border border-white/15 bg-[#0a0a0a] p-4 text-sm text-white">
      <div className="flex items-center justify-between gap-2"><h2 className="font-bold">Personnaliser</h2><button type="button" aria-label="Fermer" onClick={onClose} className="p-2">✕</button></div>
      <div className="flex gap-2">{["widgets", "sports"].map((id) => <button type="button" key={id} aria-pressed={tab === id} onClick={() => setTab(id)} className="rounded-full border border-white/20 px-3 py-1.5 capitalize aria-pressed:bg-white aria-pressed:text-black">{id}</button>)}</div>
      <div>{tab === "widgets"
        ? <List labels={widgets} order={widgetOrder} hidden={widgetsHidden} setOrder={setWidgetOrder} setHidden={setWidgetsHidden} />
        : <List labels={sports} order={sportOrder} hidden={sportsHidden} setOrder={setSportOrder} setHidden={setSportsHidden} />}</div>
      <label className="flex items-center gap-2"><input type="checkbox" checked={rotate} onChange={(e) => setRotate(e.target.checked)} /> Rotation intelligente sur mobile</label>
      <button disabled={preferences.saving} className="rounded-full bg-white p-2 font-semibold text-black disabled:opacity-50">Enregistrer</button>
    </form>
  </div>;
}
