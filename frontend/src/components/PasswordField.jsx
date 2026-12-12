"use client";

import { useId, useState } from "react";

// Preserve the existing input styling and keep each password toggle independent.
export default function PasswordField({ label, className = "form-input", id, style, ...inputProps }) {
  const generatedId = useId();
  const inputId = id || generatedId;
  const [visible, setVisible] = useState(false);

  return (
    <div className="block">
      <label htmlFor={inputId} className="form-label">{label}</label>
      <div className="relative">
        <input
          {...inputProps}
          id={inputId}
          type={visible ? "text" : "password"}
          className={className}
          style={{ ...style, paddingInlineEnd: "3.25rem" }}
        />
        <button
          type="button"
          aria-label={visible ? "Hide password" : "Show password"}
          aria-controls={inputId}
          title={visible ? "Hide password" : "Show password"}
          onClick={() => setVisible(current => !current)}
          className="absolute inset-y-0 right-0 flex w-12 items-center justify-center rounded-r-xl text-[#71809a] hover:text-[#26469b] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-4px] focus-visible:outline-[#26469b]"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"
            strokeLinejoin="round" aria-hidden="true" focusable="false">
            {visible ? (
              <>
                <path d="m3 3 18 18" />
                <path d="M10.6 10.7a2 2 0 0 0 2.7 2.7" />
                <path d="M9.8 5.2A11 11 0 0 1 12 5c7 0 11 7 11 7a15 15 0 0 1-3.1 3.8M6.4 6.4C3 8.5 1 12 1 12s4 7 11 7a10 10 0 0 0 5-1.3" />
              </>
            ) : (
              <>
                <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12Z" />
                <circle cx="12" cy="12" r="3" />
              </>
            )}
          </svg>
        </button>
      </div>
    </div>
  );
}
