
import React, { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase.js";

const NAV = [
  ["overview", "Overview"],
  ["organisations", "Organisations"],
  ["users", "Users and roles"],
  ["subscriptions", "Subscriptions"],
  ["images", "Shared images"],
  ["audit", "Audit logs"],
];

const PLANS = ["starter", "professional", "industrial", "enterprise"];

const pretty = value =>
  String(value ?? "")
    .replaceAll("_", " ")
    .replace(/\b\w/g, c => c.toUpperCase());

function Table({ headers, rows }) {
  return (
    <div className="ac-admin-table-wrap">
      <table className="ac-admin-table">
        <thead>
          <tr>{headers.map(h => <th key={h}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.length ? rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => <td key={j}>{cell}</td>)}
            </tr>
          )) : (
            <tr>
              <td colSpan={headers.length}>No records found.</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function ActionIcon({ type }) {
  const paths = {
    archive: (
      <>
        <path d="M3 4h18v4H3z" />
        <path d="M5 8v12h14V8" />
        <path d="M9 12h6" />
      </>
    ),
    trash: (
      <>
        <path d="M3 6h18" />
        <path d="M8 6V4h8v2" />
        <path d="m19 6-1 14H6L5 6" />
        <path d="M10 11v5M14 11v5" />
      </>
    ),
    cancel: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="m9 9 6 6m0-6-6 6" />
      </>
    ),
  };

  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[type] || paths.trash}
    </svg>
  );
}

function IconButton({
  label,
  type = "trash",
  onClick,
  disabled = false,
}) {
  return (
    <button
      type="button"
      className="ac-admin-icon-button danger"
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
    >
      <ActionIcon type={type} />
    </button>
  );
}

export default function AdminPortal({ user }) {
  const [tab, setTab] = useState("overview");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [organizations, setOrganizations] = useState([]);
  const [memberships, setMemberships] = useState([]);
  const [subscriptions, setSubscriptions] = useState([]);
  const [assets, setAssets] = useState([]);
  const [assessments, setAssessments] = useState([]);
  const [images, setImages] = useState([]);
  const [audit, setAudit] = useState([]);

  const [orgName, setOrgName] = useState("");
  const [orgSlug, setOrgSlug] = useState("");
  const [plan, setPlan] = useState("starter");

  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteOrg, setInviteOrg] = useState("");
  const [inviteRole, setInviteRole] = useState("staff");

  const [selectedOrg, setSelectedOrg] = useState("");

  const [imageKey, setImageKey] = useState("overview-hero");
  const overviewImageKeys = [
    ["overview-hero", "Overview hero image"],
    ["overview-motor", "Motor monitoring image"],
    ["overview-roller", "Roller machine image"],
    ["overview-rotating", "Rotating equipment image"],
    ["overview-bearing", "Bearing assembly image"],
  ];
  const [imageAlt, setImageAlt] = useState(
    "ACOUSTIQ AI industrial dashboard"
  );

  const orgMap = Object.fromEntries(
    organizations.map(org => [org.id, org.name])
  );

  const load = useCallback(async () => {
    setBusy(true);
    setError("");

    try {
      const requests = await Promise.all([
        supabase.from("organizations").select("*")
          .order("created_at", { ascending: false }),

        supabase.from("organization_memberships")
          .select("organization_id,user_id,role,status,created_at")
          .order("created_at", { ascending: false }),

        supabase.from("organization_subscriptions").select("*")
          .order("created_at", { ascending: false }),

        supabase.from("assets")
          .select("id,organization_id,name,asset_type,site_name,created_at")
          .order("created_at", { ascending: false })
          .limit(500),

        supabase.from("assessments")
          .select("id,organization_id,asset_id,assessed_at,engine_version")
          .order("assessed_at", { ascending: false })
          .limit(500),

        supabase.from("shared_dashboard_assets").select("*")
          .order("asset_key"),

        supabase.from("audit_logs").select("*")
          .order("created_at", { ascending: false })
          .limit(250),
      ]);

      const setters = [
        setOrganizations,
        setMemberships,
        setSubscriptions,
        setAssets,
        setAssessments,
        setImages,
        setAudit,
      ];

      const errors = [];

      requests.forEach((result, i) => {
        if (result.error) {
          errors.push(result.error.message);
        } else {
          setters[i](result.data ?? []);
        }
      });

      if (errors.length) {
        setError(errors.join(" | "));
      }
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function auditEvent(action, type, id, details = {}) {
    const { error } = await supabase.from("audit_logs").insert({
      actor_id: user.id,
      action,
      entity_type: type,
      entity_id: id ? String(id) : null,
      details,
    });

    if (error) throw error;
  }

  async function run(task, message) {
    setError("");
    setNotice("");

    try {
      await task();
      setNotice(message);
      await load();
    } catch (e) {
      setError(e.message || String(e));
    }
  }

  async function createOrganization(event) {
    event.preventDefault();

    await run(async () => {
      const name = orgName.trim();
      const slug = orgSlug.trim().toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/^-|-$/g, "");

      if (!name || !slug) {
        throw new Error("Enter an organisation name and slug.");
      }

      const { data, error } = await supabase
        .from("organizations")
        .insert({ name, slug, created_by: user.id })
        .select()
        .single();

      if (error) throw error;

      const result = await supabase
        .from("organization_subscriptions")
        .insert({
          organization_id: data.id,
          plan_code: plan,
          status: "trial",
        });

      if (result.error) throw result.error;

      await auditEvent(
        "organization_created",
        "organization",
        data.id,
        { name, slug }
      );

      setOrgName("");
      setOrgSlug("");
    }, "Organisation created.");
  }

  async function changeOrganization(org) {
    await run(async () => {
      const status = org.status === "active"
        ? "suspended"
        : "active";

      const { error } = await supabase
        .from("organizations")
        .update({ status })
        .eq("id", org.id);

      if (error) throw error;

      await auditEvent(
        "organization_status_changed",
        "organization",
        org.id,
        { status }
      );
    }, "Organisation status updated.");
  }

  async function inviteUser(event) {
    event.preventDefault();

    await run(async () => {
      if (!inviteOrg) {
        throw new Error("Select an organisation.");
      }

      const { data, error } = await supabase.functions.invoke(
        "admin-invite-user",
        {
          body: {
            email: inviteEmail.trim(),
            organization_id: inviteOrg,
            role: inviteRole,
          },
        }
      );

      if (error) throw error;
      if (data?.error) throw new Error(data.error);

      setInviteEmail("");

      await auditEvent(
        "user_invitation_requested",
        "user",
        data.user_id,
        {
          email: data.email,
          organization_id: inviteOrg,
          role: inviteRole,
        }
      );
    }, "Invitation sent.");
  }

  async function resendInvitation(row) {
    await run(async () => {
      const { data, error } = await supabase.functions.invoke(
        "admin-invite-user",
        {
          body: {
            action: "resend",
            organization_id: row.organization_id,
            user_id: row.user_id,
          },
        }
      );

      if (error) throw error;
      if (data?.error) throw new Error(data.error);
    }, "Registration link resent.");
  }
  async function changeMembership(row, field, value) {
    const allowed = {
      role: ["customer_admin", "staff", "viewer"],
      status: ["active", "invited", "suspended"],
    };

    if (!allowed[field]?.includes(value)) {
      setError("Invalid membership value.");
      return;
    }

    await run(async () => {
      const { error } = await supabase
        .from("organization_memberships")
        .update({ [field]: value })
        .eq("organization_id", row.organization_id)
        .eq("user_id", row.user_id);

      if (error) throw error;

      await auditEvent(
        "membership_updated",
        "membership",
        row.user_id,
        {
          organization_id: row.organization_id,
          [field]: value,
        }
      );
    }, "Membership updated.");
  }

  async function removeMembership(row) {
    const orgName = orgMap[row.organization_id] || "this organisation";

    if (!window.confirm(
      `Remove this user's access to ${orgName}? Their Supabase account will not be deleted.`
    )) return;

    await run(async () => {
      const { error } = await supabase
        .from("organization_memberships")
        .delete()
        .eq("organization_id", row.organization_id)
        .eq("user_id", row.user_id);

      if (error) throw error;

      await auditEvent(
        "membership_removed",
        "membership",
        row.user_id,
        {
          organization_id: row.organization_id,
          previous_role: row.role,
          previous_status: row.status,
        }
      );
    }, "User removed from organisation.");
  }

  async function createSubscription(event) {
    event.preventDefault();

    await run(async () => {
      if (!selectedOrg) {
        throw new Error("Select an organisation.");
      }

      const { data, error } = await supabase
        .from("organization_subscriptions")
        .insert({
          organization_id: selectedOrg,
          plan_code: plan,
          status: "trial",
        })
        .select()
        .single();

      if (error) throw error;

      await auditEvent(
        "subscription_created",
        "subscription",
        data.id,
        { plan_code: plan }
      );
    }, "Subscription created.");
  }

  async function changeSubscription(row, field, value) {
    const allowed = {
      status: ["trial", "active", "past_due", "cancelled", "expired"],
      plan_code: PLANS,
    };

    if (!allowed[field]?.includes(value)) {
      setError("Invalid subscription value.");
      return;
    }

    await run(async () => {
      const { error } = await supabase
        .from("organization_subscriptions")
        .update({ [field]: value })
        .eq("id", row.id);

      if (error) throw error;

      await auditEvent(
        "subscription_updated",
        "subscription",
        row.id,
        { [field]: value }
      );
    }, "Subscription updated.");
  }

  async function cancelSubscription(row) {
    if (["cancelled", "expired"].includes(row.status)) return;

    if (!window.confirm(
      `Cancel the ${pretty(row.plan_code)} subscription for ${
        orgMap[row.organization_id] || "this organisation"
      }? The subscription record will be retained.`
    )) return;

    await run(async () => {
      const { error } = await supabase
        .from("organization_subscriptions")
        .update({ status: "cancelled" })
        .eq("id", row.id);

      if (error) throw error;

      await auditEvent(
        "subscription_cancelled",
        "subscription",
        row.id,
        {
          organization_id: row.organization_id,
          previous_status: row.status,
          plan_code: row.plan_code,
        }
      );
    }, "Subscription cancelled.");
  }

  async function uploadImage(event) {
    const file = event.target.files?.[0];
    event.target.value = "";

    if (!file) return;

    await run(async () => {
      const types = [
        "image/png",
        "image/jpeg",
        "image/webp",
        "image/svg+xml",
      ];

      if (!types.includes(file.type)) {
        throw new Error("Use PNG, JPEG, WebP or SVG.");
      }

      if (file.size > 10 * 1024 * 1024) {
        throw new Error("Maximum image size is 10 MB.");
      }

      const key = imageKey.trim()
        .replace(/[^a-zA-Z0-9_-]/g, "");

      if (!key) {
        throw new Error("Enter an image key.");
      }

      const ext = file.name.split(".").pop().toLowerCase();
      const path = `${key}/${crypto.randomUUID()}.${ext}`;

      const { error: uploadError } = await supabase.storage
        .from("acoustiq-shared-assets")
        .upload(path, file, { contentType: file.type });

      if (uploadError) throw uploadError;

      const { error: manifestError } = await supabase
        .from("shared_dashboard_assets")
        .upsert({
          asset_key: key,
          storage_path: path,
          alt_text: imageAlt,
          updated_by: user.id,
        });

      if (manifestError) {
        await supabase.storage
          .from("acoustiq-shared-assets")
          .remove([path]);

        throw manifestError;
      }

      await auditEvent(
        "shared_image_uploaded",
        "shared_dashboard_asset",
        key,
        { storage_path: path }
      );
    }, "Shared image uploaded.");
  }

  async function removeImage(row) {
    if (!window.confirm(`Remove ${row.asset_key}?`)) return;

    await run(async () => {
      const { error } = await supabase
        .from("shared_dashboard_assets")
        .delete()
        .eq("asset_key", row.asset_key);

      if (error) throw error;

      const { error: storageError } = await supabase.storage
        .from("acoustiq-shared-assets")
        .remove([row.storage_path]);

      if (storageError) throw storageError;

      await auditEvent(
        "shared_image_removed",
        "shared_dashboard_asset",
        row.asset_key,
        { storage_path: row.storage_path }
      );
    }, "Shared image removed.");
  }

  const publicImageUrl = path =>
    supabase.storage
      .from("acoustiq-shared-assets")
      .getPublicUrl(path).data.publicUrl;

  const stats = [
    ["Organisations", organizations.length],
    ["Memberships", memberships.length],
    ["Registered assets", assets.length],
    ["Assessments", assessments.length],
  ];

  return (
    <div className="ac-admin-shell">
      <aside className="ac-admin-sidebar">
        <div className="ac-admin-brand">
          ACOUSTIQ <span>AI</span>
        </div>

        <p className="ac-admin-eyebrow">PLATFORM CONTROL</p>

        <nav>
          {NAV.map(([id, label]) => (
            <button
              key={id}
              className={tab === id ? "active" : ""}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </nav>

        <div className="ac-admin-side-foot">
          <small>PLATFORM OWNER</small>
          <strong>{user.email}</strong>
          <button
            className="ac-admin-button-secondary"
            onClick={() => supabase.auth.signOut()}
          >
            Sign out
          </button>
        </div>
      </aside>

      <main className="ac-admin-main">
        <header className="ac-admin-header">
          <div>
            <p className="ac-admin-eyebrow">
              ACOUSTIQ AI / ADMINISTRATION
            </p>
            <h1>{NAV.find(x => x[0] === tab)?.[1]}</h1>
          </div>

          <button
            className="ac-admin-button-secondary"
            disabled={busy}
            onClick={load}
          >
            {busy ? "Refreshing..." : "Refresh"}
          </button>
        </header>

        {notice && (
          <div className="ac-admin-notice">{notice}</div>
        )}

        {error && (
          <div className="ac-admin-error">{error}</div>
        )}

        {tab === "overview" && (
          <>
            <section className="ac-admin-stats">
              {stats.map(([name, value]) => (
                <article key={name}>
                  <span>{name}</span>
                  <strong>{value}</strong>
                </article>
              ))}
            </section>

            <section className="ac-admin-panel">
              <h2>Platform overview</h2>
              <p>
                Platform Owner administration is protected by
                Supabase Auth and database row-level security.
              </p>
              <p>
                The acoustic analysis engine remains separate
                from this administration interface.
              </p>
              <p>Audit records loaded: {audit.length}</p>
            </section>
          </>
        )}

        {tab === "organisations" && (
          <>
            <section className="ac-admin-panel">
              <h2>Create organisation</h2>

              <form
                className="ac-admin-form-grid"
                onSubmit={createOrganization}
              >
                <label>
                  Organisation name
                  <input
                    required
                    value={orgName}
                    onChange={e => setOrgName(e.target.value)}
                  />
                </label>

                <label>
                  Unique slug
                  <input
                    required
                    value={orgSlug}
                    onChange={e => setOrgSlug(e.target.value)}
                  />
                </label>

                <label>
                  Plan
                  <select
                    value={plan}
                    onChange={e => setPlan(e.target.value)}
                  >
                    {PLANS.map(x => (
                      <option key={x} value={x}>
                        {pretty(x)}
                      </option>
                    ))}
                  </select>
                </label>

                <button>Create organisation</button>
              </form>
            </section>

            <section className="ac-admin-panel">
              <h2>Organisations</h2>

              <Table
                headers={[
                  "Name",
                  "Slug",
                  "Status",
                  "Created",
                  "Action",
                ]}
                rows={organizations.map(org => [
                  org.name,
                  org.slug,
                  pretty(org.status),
                  new Date(org.created_at).toLocaleDateString(),
                  <IconButton
                    key={`org-${org.id}`}
                    type="archive"
                    label={
                      org.status === "active"
                        ? "Suspend organisation"
                        : "Reactivate organisation"
                    }
                    onClick={() => changeOrganization(org)}
                  />,
                ])}
              />
            </section>
          </>
        )}

        {tab === "users" && (
          <>
            <section className="ac-admin-panel">
              <h2>Invite user</h2>

              <form
                className="ac-admin-form-grid"
                onSubmit={inviteUser}
              >
                <label>
                  Email
                  <input
                    type="email"
                    required
                    value={inviteEmail}
                    onChange={e => setInviteEmail(e.target.value)}
                  />
                </label>

                <label>
                  Organisation
                  <select
                    required
                    value={inviteOrg}
                    onChange={e => setInviteOrg(e.target.value)}
                  >
                    <option value="">Select organisation</option>
                    {organizations.map(org => (
                      <option key={org.id} value={org.id}>
                        {org.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  Role
                  <select
                    value={inviteRole}
                    onChange={e => setInviteRole(e.target.value)}
                  >
                    <option value="customer_admin">Customer admin</option>
                    <option value="staff">Staff</option>
                    <option value="viewer">Viewer</option>
                  </select>
                </label>

                <button>Send invitation</button>
              </form>
            </section>

            <section className="ac-admin-panel">
              <h2>Organisation memberships</h2>

              <Table
                headers={[
                  "Organisation",
                  "User ID",
                  "Role",
                  "Status",
                  "Action",
                ]}
                rows={memberships.map(row => [
                  orgMap[row.organization_id] ||
                    row.organization_id,

                  <code key={`uid-${row.user_id}`}>
                    {row.user_id}
                  </code>,

                  <select
                    key={`role-${row.user_id}-${row.organization_id}`}
                    value={row.role}
                    onChange={e =>
                      changeMembership(row, "role", e.target.value)
                    }
                  >
                    <option value="customer_admin">
                      Customer admin
                    </option>
                    <option value="staff">Staff</option>
                    <option value="viewer">Viewer</option>
                  </select>,

                  <select
                    key={`status-${row.user_id}-${row.organization_id}`}
                    value={row.status}
                    onChange={e =>
                      changeMembership(row, "status", e.target.value)
                    }
                  >
                    <option value="active">Active</option>
                    <option value="invited">Invited</option>
                    <option value="suspended">Suspended</option>
                  </select>,

                  <div className="ac-admin-membership-actions">
                    {row.status === "invited" && (
                      <button
                        type="button"
                        className="ac-admin-resend-button"
                        disabled={busy}
                        onClick={() => resendInvitation(row)}
                      >
                        Resend invitation
                      </button>
                    )}
                    <IconButton
                      key={`remove-${row.user_id}-${row.organization_id}`}
                      label="Remove user from organisation"
                      onClick={() => removeMembership(row)}
                    />
                  </div>,
                ])}
              />
            </section>
          </>
        )}

        {tab === "subscriptions" && (
          <>
            <section className="ac-admin-panel">
              <h2>Create subscription</h2>

              <form
                className="ac-admin-form-grid"
                onSubmit={createSubscription}
              >
                <label>
                  Organisation
                  <select
                    required
                    value={selectedOrg}
                    onChange={e => setSelectedOrg(e.target.value)}
                  >
                    <option value="">Select organisation</option>
                    {organizations.map(org => (
                      <option key={org.id} value={org.id}>
                        {org.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  Plan
                  <select
                    value={plan}
                    onChange={e => setPlan(e.target.value)}
                  >
                    {PLANS.map(x => (
                      <option key={x} value={x}>
                        {pretty(x)}
                      </option>
                    ))}
                  </select>
                </label>

                <button>Create trial subscription</button>
              </form>
            </section>

            <section className="ac-admin-panel">
              <h2>Subscriptions</h2>

              <Table
                headers={[
                  "Organisation",
                  "Plan",
                  "Status",
                  "Start",
                  "End",
                  "Action",
                ]}
                rows={subscriptions.map(row => [
                  orgMap[row.organization_id] ||
                    row.organization_id,

                  <select
                    key={`plan-${row.id}`}
                    value={row.plan_code}
                    onChange={e =>
                      changeSubscription(
                        row,
                        "plan_code",
                        e.target.value
                      )
                    }
                  >
                    {PLANS.map(x => (
                      <option key={x} value={x}>
                        {pretty(x)}
                      </option>
                    ))}
                  </select>,

                  <select
                    key={`sub-status-${row.id}`}
                    value={row.status}
                    onChange={e =>
                      changeSubscription(
                        row,
                        "status",
                        e.target.value
                      )
                    }
                  >
                    {[
                      "trial",
                      "active",
                      "past_due",
                      "cancelled",
                      "expired",
                    ].map(x => (
                      <option key={x} value={x}>
                        {pretty(x)}
                      </option>
                    ))}
                  </select>,

                  row.starts_at
                    ? new Date(row.starts_at).toLocaleDateString()
                    : "—",

                  row.ends_at
                    ? new Date(row.ends_at).toLocaleDateString()
                    : "—",

                  <IconButton
                    key={`cancel-${row.id}`}
                    type="cancel"
                    label="Cancel subscription"
                    disabled={["cancelled", "expired"].includes(row.status)}
                    onClick={() => cancelSubscription(row)}
                  />,
                ])}
              />
            </section>
          </>
        )}

        {tab === "images" && (
          <>
            <section className="ac-admin-panel">
              <h2>Overview dashboard pictures</h2>
              <p>Select any Overview picture below, then upload its replacement. Only the Platform Owner can manage these shared images.</p>

              <form
                className="ac-admin-form-grid"
                onSubmit={e => e.preventDefault()}
              >
                <label>
                  Overview picture to replace
                  <select
                    size={5}
                    value={imageKey}
                    onChange={e => setImageKey(e.target.value)}
                    aria-label="Choose one of the five Overview dashboard pictures"
                  >
                    {overviewImageKeys.map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  Alternative text
                  <input
                    value={imageAlt}
                    onChange={e => setImageAlt(e.target.value)}
                  />
                </label>

                <label>
                  Upload image
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                    onChange={uploadImage}
                  />
                </label>
              </form>
            </section>

            <section className="ac-admin-image-grid">
              {images.map(row => (
                <article
                  className="ac-admin-panel"
                  key={row.asset_key}
                >
                  <img
                    src={publicImageUrl(row.storage_path)}
                    alt={row.alt_text}
                  />

                  <strong>{row.asset_key}</strong>
                  <small>{row.storage_path}</small>

                  <IconButton
                    label="Remove shared image"
                    onClick={() => removeImage(row)}
                  />
                </article>
              ))}

              {!images.length && (
                <p>No shared images registered.</p>
              )}
            </section>
          </>
        )}

        {tab === "audit" && (
          <section className="ac-admin-panel">
            <h2>Audit logs</h2>

            <Table
              headers={[
                "Time",
                "Actor",
                "Action",
                "Entity",
                "Details",
              ]}
              rows={audit.map(row => [
                new Date(row.created_at).toLocaleString(),
                row.actor_id || "System",
                row.action,
                `${row.entity_type} ${row.entity_id || ""}`,
                <code key={row.id}>
                  {JSON.stringify(row.details)}
                </code>,
              ])}
            />
          </section>
        )}

        <footer className="ac-admin-footer">
          <span>
            ACOUSTIQ AI · Industrial Intelligence & Acoustic
            Condition Monitoring
          </span>
          <span>Developed by Davitech</span>
        </footer>
      </main>
    </div>
  );
}
