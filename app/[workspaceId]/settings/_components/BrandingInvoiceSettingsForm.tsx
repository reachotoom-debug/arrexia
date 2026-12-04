"use client";
import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import { paymentSettingsSchema, type PaymentSettingsFormValues } from "@/lib/schemas/settings";
import { savePaymentSettings } from "../actions";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ScrollTabStrip } from "@/components/layout/ScrollTabStrip";
import { cn } from "@/lib/utils";
import { SettingsCard } from "./SettingsCard";
import { LogoUploader } from "@/components/settings/LogoUploader";
import type { WorkspaceSettings } from "@/lib/settings/loadSettings";

interface BrandingInvoiceSettingsFormProps {
  workspaceId: string;
  settings: WorkspaceSettings;
}

const CURRENCIES = [
  { value: "USD", label: "USD - US Dollar" },
  { value: "EUR", label: "EUR - Euro" },
  { value: "GBP", label: "GBP - British Pound" },
  { value: "JOD", label: "JOD - Jordanian Dinar" },
  { value: "AED", label: "AED - UAE Dirham" },
  { value: "SAR", label: "SAR - Saudi Riyal" },
  { value: "EGP", label: "EGP - Egyptian Pound" },
  { value: "NGN", label: "NGN - Nigerian Naira" },
];

type BrandTab = "invoice" | "payments" | "thankyou";
type FormInput = z.input<typeof paymentSettingsSchema>;

const bankFields = [
  ["paymentBankName", "Bank name"],
  ["paymentBankAccountName", "Bank account name"],
  ["paymentBankAccountNumber", "Bank account number"],
  ["paymentBankSwift", "SWIFT / BIC"],
  ["paymentBankIban", "IBAN"],
] as const;

const secondaryFields = [
  ["paymentPaypalHandle", "PayPal handle or email"],
  ["paymentStripeDescriptor", "Statement descriptor"],
] as const;

const paymentFieldNames = [...bankFields, ...secondaryFields].map(([name]) => name);
const inputClass = "w-full min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-transparent focus:ring-2 focus:ring-blue-600";
const labelClass = "mb-1 block text-sm font-medium text-slate-700";

export function BrandingInvoiceSettingsForm({
  workspaceId,
  settings,
}: BrandingInvoiceSettingsFormProps) {
  const router = useRouter();
  const [tab, setTab] = useState<BrandTab>("invoice");
  const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const savedBank = useRef({
    paymentBankIban: settings.paymentDetails.bankIban || "",
    paymentBankAccountNumber: settings.paymentDetails.bankAccountNumber || "",
  });
  const savedCurrency = settings.payments.defaultCurrency;
  const currencyOptions = CURRENCIES.some(({ value }) => value === savedCurrency)
    ? CURRENCIES
    : [...CURRENCIES, { value: savedCurrency, label: `${savedCurrency} (saved)` }];

  const {
    register,
    handleSubmit,
    setValue,
    setError,
    getValues,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<FormInput, unknown, PaymentSettingsFormValues>({
    shouldUnregister: false,
    resolver: (values, context, options) => zodResolver(paymentSettingsSchema)({
      ...values,
      paymentBankIban: values.paymentBankIban === savedBank.current.paymentBankIban
        ? undefined : values.paymentBankIban,
      paymentBankAccountNumber: values.paymentBankAccountNumber === savedBank.current.paymentBankAccountNumber
        ? undefined : values.paymentBankAccountNumber,
    }, context, options),
    defaultValues: {
      defaultCurrency: savedCurrency,

      workspaceDisplayName: settings.branding.businessName || "",
      brandingBusinessLegalName: settings.branding.businessLegalName || "",
      brandingLogoUrl: settings.branding.logoUrl || "",
      brandingBusinessAddress: settings.branding.businessAddress || "",
      businessEmail: settings.branding.businessEmail || "",
      brandingBusinessPhone: settings.branding.businessPhone || "",
      brandingWebsite: settings.branding.website || "",
      brandingTaxId: settings.branding.taxId || "",

      paymentBankName: settings.paymentDetails.bankName || "",
      paymentBankAccountName: settings.paymentDetails.bankAccountName || "",
      paymentBankAccountNumber: settings.paymentDetails.bankAccountNumber || "",
      paymentBankSwift: settings.paymentDetails.bankSwift || "",
      paymentBankIban: settings.paymentDetails.bankIban || "",
      paymentPaypalHandle: settings.paymentDetails.paypalHandle || "",
      paymentStripeDescriptor: settings.paymentDetails.stripeDescriptor || "",
      paymentOtherInstructions: settings.paymentDetails.otherInstructions || "",

      invoiceThankYouNote: settings.invoice.thankYouNote || "",
    },
  });

  const onSubmit = async (values: PaymentSettingsFormValues) => {
    const savedLabel = tab === "payments" ? "Payment details" : "Settings";
    const submitted = getValues();
    const result = await savePaymentSettings(workspaceId, values).catch(() => ({
      success: false as const,
      error: "Could not save changes. Try again.",
      fieldErrors: undefined,
    }));
    if (result.success) {
      if (values.paymentBankIban !== undefined) savedBank.current.paymentBankIban = submitted.paymentBankIban ?? "";
      if (values.paymentBankAccountNumber !== undefined) savedBank.current.paymentBankAccountNumber = submitted.paymentBankAccountNumber ?? "";
      setFeedback({ error: false, text: `${savedLabel} saved.` });
      router.refresh();
    } else {
      for (const name of [...paymentFieldNames, "paymentOtherInstructions"] as const) {
        const message = result.fieldErrors?.[name]?.[0];
        if (message) setError(name, { type: "server", message });
      }
      if ([...paymentFieldNames, "paymentOtherInstructions"].some((name) => result.fieldErrors?.[name]?.length)) {
        setTab("payments");
      }
      setFeedback({ error: true, text: result.error || "Could not save changes. Try again." });
    }
  };

  const renderPaymentField = ([name, label]: (typeof bankFields | typeof secondaryFields)[number]) => {
    const error = errors[name]?.message;
    const isIban = name === "paymentBankIban";
    const description = [isIban && "payment-iban-help", error && `${name}-error`].filter(Boolean).join(" ");
    return (
      <div key={name} className="min-w-0">
        <label htmlFor={name} className={labelClass}>{label}</label>
        <input
          id={name}
          type="text"
          {...register(name)}
          aria-invalid={!!error}
          aria-describedby={description || undefined}
          className={inputClass}
        />
        {isIban && (
          <p id="payment-iban-help" className="mt-1 text-xs text-slate-600">
            We check the format and check digits. This does not verify account existence or ownership.
          </p>
        )}
        {error && <p id={`${name}-error`} className="mt-1 text-xs text-red-600">{error}</p>}
      </div>
    );
  };

  const saveFooter = (
    <div className="flex flex-wrap items-center justify-end gap-3">
      <p role="status" className="text-sm text-slate-700">
        {isSubmitting ? "Saving changes…" : feedback && !feedback.error ? feedback.text : null}
      </p>
      {feedback?.error && !isSubmitting && <p role="alert" className="text-sm text-red-600">{feedback.text}</p>}
      <Button type="submit" disabled={isSubmitting}>
        {isSubmitting ? "Saving…" : tab === "payments" ? "Save payment details" : "Save Changes"}
      </Button>
    </div>
  );

  const tabBtn = (active: boolean) =>
    cn(
      "shrink-0 whitespace-nowrap border-b-2 px-2 py-3 text-sm font-medium transition-colors",
      active
        ? "border-blue-500 text-blue-600"
        : "border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-700"
    );

  return (
    <form onSubmit={handleSubmit(onSubmit, (invalid) => {
      if (paymentFieldNames.some((name) => invalid[name]) || invalid.paymentOtherInstructions) setTab("payments");
      setFeedback({ error: true, text: "Check the settings fields and try again." });
    })} className="w-full min-w-0 max-w-5xl space-y-6">
      <ScrollTabStrip aria-label="Branding and invoice sections">
        <button type="button" className={tabBtn(tab === "invoice")} onClick={() => setTab("invoice")}>
          Invoice & currency
        </button>
        <button type="button" className={tabBtn(tab === "payments")} onClick={() => setTab("payments")}>
          Payment details
        </button>
        <button type="button" className={tabBtn(tab === "thankyou")} onClick={() => setTab("thankyou")}>
          Thank-you text
        </button>
      </ScrollTabStrip>

      <SettingsCard footer={saveFooter}>
        <input type="hidden" {...register("brandingBusinessAddress")} />
        <input type="hidden" {...register("businessEmail")} />
        <input type="hidden" {...register("brandingBusinessPhone")} />
        <input type="hidden" {...register("brandingWebsite")} />
        <input type="hidden" {...register("brandingTaxId")} />
        {tab === "invoice" && (
        <div className="grid gap-8 md:gap-10">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Basic information</h3>
            <p className="mt-1 text-xs text-slate-500">
              Used for new invoices and payments. Existing records keep their currency.
            </p>
            <div className="mt-3">
              <label className="mb-1 block text-sm font-medium text-slate-700">
                Default Currency *
              </label>
              <select
                {...register("defaultCurrency")}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-transparent focus:ring-2 focus:ring-blue-600"
              >
                {currencyOptions.map((currency) => (
                  <option key={currency.value} value={currency.value}>
                    {currency.label}
                  </option>
                ))}
              </select>
              {errors.defaultCurrency && (
                <p className="mt-1 text-xs text-red-600">{errors.defaultCurrency.message}</p>
              )}
            </div>
          </div>

          <div className="border-t border-slate-100 pt-6">
            <h3 className="text-sm font-semibold text-slate-900">Branding</h3>
            <div className="mt-3 grid grid-cols-1 gap-6 md:grid-cols-2">
              <div className="md:col-span-2">
                <label className="mb-1 block text-sm font-medium text-slate-700">
                  Business display name
                </label>
                <input
                  type="text"
                  {...register("workspaceDisplayName")}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-transparent focus:ring-2 focus:ring-blue-600"
                  placeholder="e.g. Arrexia"
                />
                {errors.workspaceDisplayName && (
                  <p className="mt-1 text-xs text-red-600">{errors.workspaceDisplayName.message}</p>
                )}
              </div>

              <div className="md:col-span-2">
                <label className="mb-1 block text-sm font-medium text-slate-700">
                  Business legal name (optional)
                </label>
                <input
                  type="text"
                  {...register("brandingBusinessLegalName")}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-transparent focus:ring-2 focus:ring-blue-600"
                  placeholder="e.g. Arrexia LLC"
                />
                {errors.brandingBusinessLegalName && (
                  <p className="mt-1 text-xs text-red-600">{errors.brandingBusinessLegalName.message}</p>
                )}
              </div>

              <div className="md:col-span-2">
                <label className="mb-1 block text-sm font-medium text-slate-700">
                  Logo
                </label>
                <input type="hidden" {...register("brandingLogoUrl")} />
                <LogoUploader
                  workspaceId={workspaceId}
                  value={watch("brandingLogoUrl") || null}
                  onChange={(url) =>
                    setValue("brandingLogoUrl", url, { shouldValidate: true, shouldDirty: true })
                  }
                />
                <p className="mt-1 text-xs text-slate-500">
                  Shown on invoices, PDFs, and client-facing emails.
                </p>
                {errors.brandingLogoUrl && (
                  <p className="mt-1 text-xs text-red-600">{errors.brandingLogoUrl.message}</p>
                )}
              </div>

            </div>
          </div>
        </div>
        )}

        {tab === "payments" && (
          <div className="grid min-w-0 gap-6">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Payment details</h3>
              <p className="mt-1 text-sm text-slate-600">Shown on invoices so clients know how to pay you.</p>
            </div>
            <fieldset className="min-w-0">
              <legend className="mb-3 text-sm font-semibold text-slate-900">Bank details</legend>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {bankFields.map(renderPaymentField)}
              </div>
            </fieldset>
            <fieldset className="min-w-0 border-t border-slate-200 pt-4">
              <legend className="float-left mb-3 w-full text-sm font-semibold text-slate-900">Other payment details (optional)</legend>
              <div className="clear-both grid grid-cols-1 gap-4 md:grid-cols-2">
                {secondaryFields.map(renderPaymentField)}
                <div className="min-w-0 md:col-span-2">
                  <label htmlFor="paymentOtherInstructions" className={labelClass}>Other payment instructions</label>
                  <textarea
                    id="paymentOtherInstructions"
                    rows={3}
                    {...register("paymentOtherInstructions")}
                    aria-invalid={!!errors.paymentOtherInstructions}
                    aria-describedby={errors.paymentOtherInstructions ? "payment-instructions-error" : undefined}
                    className={inputClass}
                    placeholder="For example, a payment reference or link"
                  />
                  {errors.paymentOtherInstructions && (
                    <p id="payment-instructions-error" className="mt-1 text-xs text-red-600">
                      {errors.paymentOtherInstructions.message}
                    </p>
                  )}
                </div>
              </div>
            </fieldset>
          </div>
        )}

        {tab === "thankyou" && (
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Invoice thank-you text</h3>
          <p className="mt-1 text-xs text-slate-500">
            Appears at the bottom of invoices and PDFs.
          </p>
          <div className="mt-3 grid grid-cols-1 gap-6">
            <textarea
              rows={6}
              {...register("invoiceThankYouNote")}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-transparent focus:ring-2 focus:ring-blue-600"
              placeholder="Thank you for your business. Please contact us if you have any questions about this invoice."
            />
          </div>
        </div>
        )}
      </SettingsCard>
    </form>
  );
}
