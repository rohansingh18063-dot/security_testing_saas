"use client";

import { useId, useState, type InputHTMLAttributes } from "react";

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, "id"> {
  label: string;
  error?: string;
  hint?: string;
  /** Renders a show/hide toggle (type is managed internally). */
  password?: boolean;
}

const inputClass =
  "h-11 w-full rounded-lg border bg-white px-3 text-base text-slate-900 placeholder:text-slate-400 " +
  "focus:outline-none focus:ring-2 focus:ring-audits-violet-700";

/** Labelled input with visible error text; 44px (h-11) touch target. */
export function TextField({ label, error, hint, password, className, ...rest }: Props) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errId = `${id}-err`;
  const [shown, setShown] = useState(false);
  const describedBy = [hint ? hintId : null, error ? errId : null].filter(Boolean).join(" ") || undefined;

  const input = (
    <input
      {...rest}
      id={id}
      type={password ? (shown ? "text" : "password") : rest.type}
      aria-invalid={error ? true : undefined}
      aria-describedby={describedBy}
      className={`${inputClass} ${error ? "border-security-rose-700" : "border-audits-violet-200"} ${
        password ? "pr-20" : ""
      } ${className ?? ""}`}
    />
  );

  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-slate-800">
        {label}
      </label>
      {password ? (
        <div className="relative">
          {input}
          <button
            type="button"
            onClick={() => setShown((s) => !s)}
            aria-pressed={shown}
            className="absolute right-1 top-0 h-11 min-w-[44px] rounded-lg px-2 text-sm font-medium text-audits-violet-700 hover:bg-audits-violet-50 focus:outline-none focus:ring-2 focus:ring-audits-violet-700"
          >
            {shown ? "Hide" : "Show"}
            <span className="sr-only"> password</span>
          </button>
        </div>
      ) : (
        input
      )}
      {hint ? (
        <p id={hintId} className="mt-1 text-xs text-slate-600">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errId} className="mt-1 text-sm text-security-rose-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}
