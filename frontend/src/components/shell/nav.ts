import { Activity, BarChart3, Database, FlaskConical, Lightbulb, Radar, ScanSearch, Users } from "lucide-react";

export const NAV = [
  { href: "/app", label: "Overview", index: "02", icon: Radar, key: "1" },
  { href: "/app/data", label: "Data Studio", index: "03", icon: Database, key: "2" },
  { href: "/app/models", label: "Model Laboratory", index: "04", icon: FlaskConical, key: "3" },
  { href: "/app/customers", label: "Customer Explorer", index: "05", icon: Users, key: "4" },
  { href: "/app/explain", label: "Explainability", index: "06", icon: ScanSearch, key: "5" },
  { href: "/app/insights", label: "Business Insights", index: "07", icon: Lightbulb, key: "6" },
  { href: "/app/monitoring", label: "Monitoring", index: "08", icon: Activity, key: "7" },
] as const;

export const NAV_ICON_FALLBACK = BarChart3;
