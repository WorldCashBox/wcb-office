"use client";
import { GenuiChart } from "../genui/GenuiChart";
type Day={date:string;received:number;closed:number};
export function AnalyticsTrendChart({days}:{days:Day[]}) {
 return <GenuiChart labels={days.map(d=>d.date.slice(8)+"."+d.date.slice(5,7))}
  series={[{name:"Поступило",values:days.map(d=>d.received),color:"var(--btn-primary-bg)"},{name:"Закрыто",values:days.map(d=>d.closed),color:"var(--ink-secondary)"}]}/>;
}
