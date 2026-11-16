"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Shell } from "@/components/Shell";
import { MaintenancePlans } from "@/components/clients/MaintenancePlans";
import { api, type User } from "@/lib/api";
import type { ClientsSettings } from "@/lib/clients";

export default function MaintenancePage() {
  const router = useRouter();
  const [user,setUser] = useState<User | null>(null);
  const [settings,setSettings] = useState<ClientsSettings | null>(null);
  const [error,setError] = useState("");
  useEffect(()=>{
    let alive=true;
    api<User>("/api/v1/auth/me").then(async me=>{
      if(!me.modules?.includes("clients")){router.replace("/");return;}
      const st=await api<ClientsSettings>("/api/v1/clients/settings");
      if(alive){setUser(me);setSettings(st);}
    }).catch(e=>{if(alive)setError(e instanceof Error?e.message:"Не удалось загрузить расписание");});
    return ()=>{alive=false;};
  },[router]);
  return <Shell userName={user?.name} userModules={user?.modules} userRole={user?.role} title="Плановые работы">
    <div className="clients"><Link className="client-card__back" href="/clients">Все клиенты</Link>
      <header><h1 className="client-card__title">Плановые работы</h1><p className="muted">Обслуживание клиентов и оборудования по расписанию.</p></header>
      {error?<p role="alert" className="error">{error}</p>:null}
      {!settings && !error?<p role="status" className="muted">Загрузка…</p>:null}
      {settings?<MaintenancePlans canCreate={settings.level!=="read"} />:null}
    </div>
  </Shell>;
}
