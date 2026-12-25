"use client";

import { useState } from "react";
import {
  CreditDialog,
  OldDuesDialog,
  PaymentDialog,
  SendBillDialog,
  StatusDialog,
  type DialogCustomer,
} from "../dialogs";

export function CustomerActions({
  customer,
  today,
  remindUrl,
  perms,
}: {
  customer: DialogCustomer;
  today: string;
  remindUrl: string;
  perms: { bill: boolean; pay: boolean; write: boolean; credit: boolean };
}) {
  const [open, setOpen] = useState<
    "bill" | "pay" | "status" | "credit" | "dues" | null
  >(null);
  const live = customer.account_status !== "cancelled";
  return (
    <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap">
      {perms.bill && live && (
        <button className="btn-primary" onClick={() => setOpen("bill")}>
          Send bill
        </button>
      )}
      {remindUrl && (
        <a
          className="btn-whatsapp"
          href={remindUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          Remind
        </a>
      )}
      {perms.pay && live && (
        <button className="btn-secondary" onClick={() => setOpen("pay")}>
          Record payment
        </button>
      )}
      {perms.credit && live && (
        <button className="btn-secondary" onClick={() => setOpen("credit")}>
          Activate, pay later
        </button>
      )}
      {perms.credit && (
        <button className="btn-secondary" onClick={() => setOpen("dues")}>
          Add old dues
        </button>
      )}
      {perms.write && (
        <button className="btn-secondary" onClick={() => setOpen("status")}>
          {customer.account_status === "active" ? "Suspend" : "Change status"}
        </button>
      )}
      {open === "bill" && (
        <SendBillDialog
          customer={customer}
          today={today}
          onClose={() => setOpen(null)}
        />
      )}
      {open === "pay" && (
        <PaymentDialog
          customer={customer}
          today={today}
          onClose={() => setOpen(null)}
        />
      )}
      {open === "status" && (
        <StatusDialog customer={customer} onClose={() => setOpen(null)} />
      )}
      {open === "dues" && (
        <OldDuesDialog
          customer={customer}
          today={today}
          onClose={() => setOpen(null)}
        />
      )}
      {open === "credit" && (
        <CreditDialog
          customer={customer}
          today={today}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}
