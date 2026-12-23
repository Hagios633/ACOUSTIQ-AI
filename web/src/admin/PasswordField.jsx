import React, { useState } from "react";

export default function PasswordField({ className = "", ...inputProps }) {
  const [visible, setVisible] = useState(false);

  return (
    <span className="ac-admin-password-field">
      <input
        {...inputProps}
        className={className}
        type={visible ? "text" : "password"}
      />
      <button
        type="button"
        className="ac-admin-password-toggle"
        onClick={() => setVisible(value => !value)}
        aria-label={visible ? "Hide password" : "Show password"}
        aria-pressed={visible}
        title={visible ? "Hide password" : "Show password"}
      >
        {visible ? (
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 3l18 18M10.6 10.6a2 2 0 002.8 2.8" />
            <path d="M9.9 5.2A10.8 10.8 0 0112 5c5.2 0 8.8 4.5 10 7-.5 1.1-1.5 2.5-3 3.7M6.2 6.2C3.8 7.8 2.4 10 2 12c1.2 2.5 4.8 7 10 7 1.2 0 2.3-.2 3.3-.7" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        )}
      </button>
    </span>
  );
}
