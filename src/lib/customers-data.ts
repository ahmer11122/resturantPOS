/*
 * Known customers: guests who gave a phone number on a dine-in, takeaway or delivery order.
 * Generated from a seed so the list is the same on every reload; a customer API replaces it later.
 */
import { seeded } from "./seeded";

export type HomeBranch = "gulberg" | "dha" | "johar";

export interface Customer {
  id: number;
  name: string;
  phone: string;
  area: string;
  home: HomeBranch;
  /** how often they order, relative to others */
  weight: number;
  /** a credit (on account) customer: their limit in Rs */
  creditLimit: number;
  /** credit owed before our history starts */
  openingCredit: number;
  /** loyalty points carried in */
  openingPoints: number;
  since: string;
}

const FIRST = ["Ahmed", "Ali", "Hamza", "Usman", "Bilal", "Fahad", "Zain", "Saad", "Hassan", "Haris", "Imran", "Kashif", "Naveed", "Asim", "Talha", "Junaid", "Shahid", "Waleed", "Adnan", "Omar", "Ayesha", "Fatima", "Sana", "Hira", "Maryam", "Zainab", "Amna", "Mahnoor", "Iqra", "Rabia", "Nadia", "Sadia", "Kiran", "Aleena", "Mehwish", "Saima", "Farah", "Noor", "Areeba", "Hafsa"];
const LAST = ["Khan", "Malik", "Butt", "Chaudhry", "Sheikh", "Qureshi", "Javed", "Iqbal", "Rana", "Mirza", "Akhtar", "Raza", "Shah", "Aslam", "Hashmi", "Nawaz", "Tariq", "Siddiqui", "Bajwa", "Gill"];
const AREAS: Record<HomeBranch, string[]> = {
  gulberg: ["Gulberg II", "Gulberg III", "Garden Town", "Model Town", "Shadman"],
  dha: ["DHA Phase 5", "DHA Phase 6", "Cantt", "Bahria Town", "DHA Phase 3"],
  johar: ["Johar Town", "Wapda Town", "Faisal Town", "Valencia", "PIA Society"],
};
const COMPANIES = ["Systems Ltd (office lunch)", "Arfa Tower tenants", "Lahore Grammar (staff)", "Packages Mall office", "Jazz regional office", "Shaukat Khanum (staff)"];

function build(): Customer[] {
  const r = seeded("customers-v1");
  const pick = <T,>(l: T[]) => l[Math.floor(r() * l.length)];
  const homes: HomeBranch[] = ["gulberg", "gulberg", "gulberg", "dha", "dha", "johar"];
  const used = new Set<string>();
  const out: Customer[] = [];
  for (let i = 0; i < 150; i++) {
    let name = "";
    do name = `${pick(FIRST)} ${pick(LAST)}`;
    while (used.has(name));
    used.add(name);
    const home = pick(homes);
    // a few regulars order far more often than everyone else
    const weight = 1 / Math.pow(i + 3, 0.85);
    const credit = i % 11 === 2 && out.filter((c) => c.creditLimit).length < 12;
    const company = credit && r() < 0.5 ? COMPANIES[out.filter((c) => c.creditLimit).length % COMPANIES.length] : null;
    const yrs = 2024 + Math.floor(r() * 3);
    out.push({
      id: i + 1,
      name: company ?? name,
      phone: `03${pick(["00", "01", "21", "33", "45", "11"])}-${String(1000000 + Math.floor(r() * 8999999)).slice(0, 7)}`,
      area: pick(AREAS[home]),
      home,
      weight,
      creditLimit: credit ? (company ? 50000 : pick([10000, 15000, 20000, 25000])) : 0,
      openingCredit: credit ? Math.round((r() * 0.45 * (company ? 50000 : 15000)) / 10) * 10 : 0,
      openingPoints: Math.floor(r() * 900),
      since: `${yrs}-${String(1 + Math.floor(r() * 12)).padStart(2, "0")}-${String(1 + Math.floor(r() * 27)).padStart(2, "0")}`,
    });
  }
  return out;
}

export const CUSTOMERS = build();
export const CUSTOMER_BY_ID = new Map(CUSTOMERS.map((c) => [c.id, c]));
export const CREDIT_CUSTOMERS = CUSTOMERS.filter((c) => c.creditLimit > 0);
export const maskPhone = (p: string) => `${p.slice(0, 5)}•••${p.slice(-3)}`;
