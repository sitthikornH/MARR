"use client";

import { useEffect, useState } from "react";
import type { EmployeeGroup, ReportAccess, SupervisorAccount, SupervisorPermissionsUpdate } from "@/lib/types";

const NONE_VALUE = ""; // sees nobody via this report
const ALL_VALUE = "all"; // every employee group

/** Encodes a ReportAccess's primary group as a single <select> value: "" (none), "all", or the group id. */
function accessValue(access: ReportAccess): string {
  if (access.all) return ALL_VALUE;
  return access.group_id === null ? NONE_VALUE : String(access.group_id);
}

/** Parses the primary <select>'s new value, keeping the existing second group unless the primary
 *  selection no longer leaves room for one (None/All), or now collides with it. */
function parsePrimaryValue(value: string, previous: ReportAccess): ReportAccess {
  if (value === ALL_VALUE) return { group_id: null, group_id2: null, all: true };
  if (value === NONE_VALUE) return { group_id: null, group_id2: null, all: false };
  const groupId = Number(value);
  return { group_id: groupId, group_id2: previous.group_id2 === groupId ? null : previous.group_id2, all: false };
}

function permissionsOf(s: SupervisorAccount): SupervisorPermissionsUpdate {
  return {
    can_manage_employees: s.can_manage_employees,
    can_manage_time_adjustment_history: s.can_manage_time_adjustment_history,
    can_delete_employees: s.can_delete_employees,
    timemint: s.timemint,
    ot: s.ot,
    fixed_time: s.fixed_time,
    allowance: s.allowance,
    mileage: s.mileage,
  };
}

const NO_ACCESS: ReportAccess = { group_id: null, group_id2: null, all: false };
const EMPTY_PERMISSIONS: SupervisorPermissionsUpdate = {
  can_manage_employees: false,
  can_manage_time_adjustment_history: false,
  can_delete_employees: false,
  timemint: NO_ACCESS,
  ot: NO_ACCESS,
  fixed_time: NO_ACCESS,
  allowance: NO_ACCESS,
  mileage: NO_ACCESS,
};

function AccessSelect({
  value,
  groups,
  disabled,
  onChange,
}: {
  value: ReportAccess;
  groups: EmployeeGroup[];
  disabled?: boolean;
  onChange: (next: ReportAccess) => void;
}) {
  // A second group is only meaningful once a specific primary group is chosen (not None/All).
  const showSecond = value.group_id !== null;
  return (
    <div className="flex flex-col items-center gap-1">
      <select
        value={accessValue(value)}
        disabled={disabled}
        onChange={(e) => onChange(parsePrimaryValue(e.target.value, value))}
        className="rounded border border-gray-300 px-1 py-0.5 text-xs"
      >
        <option value={NONE_VALUE}>None</option>
        <option value={ALL_VALUE}>All groups</option>
        {groups.map((g) => (
          <option key={g.id} value={g.id}>
            {g.name}
          </option>
        ))}
      </select>
      {showSecond && (
        <select
          value={value.group_id2 === null ? NONE_VALUE : String(value.group_id2)}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, group_id2: e.target.value === NONE_VALUE ? null : Number(e.target.value) })}
          className="rounded border border-gray-300 px-1 py-0.5 text-[11px] text-gray-600"
        >
          <option value={NONE_VALUE}>+ (none)</option>
          {groups
            .filter((g) => g.id !== value.group_id)
            .map((g) => (
              <option key={g.id} value={g.id}>
                + {g.name}
              </option>
            ))}
        </select>
      )}
    </div>
  );
}

/**
 * Settings > manage supervisor accounts (role='supervisor', no employee record). A supervisor can
 * view the TimeMint, OT & Work on holiday, Fixed Time Request, Allowance Report, and Mileage forms
 * for whichever employee group(s) they're granted below.
 */
export default function SupervisorsSection() {
  const [supervisors, setSupervisors] = useState<SupervisorAccount[]>([]);
  const [groups, setGroups] = useState<EmployeeGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [newPermissions, setNewPermissions] = useState<SupervisorPermissionsUpdate>(EMPTY_PERMISSIONS);
  const [creating, setCreating] = useState(false);

  const [busyId, setBusyId] = useState<number | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/supervisors");
      const data = await res.json().catch(() => []);
      if (!res.ok) throw new Error((data as { error?: string }).error || "Failed to load supervisors");
      setSupervisors(data as SupervisorAccount[]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    fetch("/api/employee-groups")
      .then((res) => (res.ok ? res.json() : []))
      .then(setGroups)
      .catch(() => {});
  }, []);

  async function handleCreate() {
    setError(null);
    setMessage(null);
    setCreating(true);
    try {
      const res = await fetch("/api/supervisors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password, ...newPermissions }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to create supervisor");
      setUsername("");
      setPassword("");
      setNewPermissions(EMPTY_PERMISSIONS);
      setMessage(`Created "${(data as SupervisorAccount).username}".`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setCreating(false);
    }
  }

  async function handleResetPassword(supervisor: SupervisorAccount) {
    const temp = window.prompt(`New password for "${supervisor.username}" (at least 8 characters):`);
    if (!temp) return;
    setError(null);
    setMessage(null);
    setBusyId(supervisor.id);
    try {
      const res = await fetch(`/api/supervisors/${supervisor.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: temp }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to reset password");
      setMessage(`Password reset for "${supervisor.username}".`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusyId(null);
    }
  }

  async function handlePermissionChange(supervisor: SupervisorAccount, patch: Partial<SupervisorPermissionsUpdate>) {
    setError(null);
    setBusyId(supervisor.id);
    // Optimistic update so a select/checkbox doesn't visibly revert while the request is in flight.
    const next = { ...permissionsOf(supervisor), ...patch };
    setSupervisors((list) => list.map((s) => (s.id === supervisor.id ? { ...s, ...next } : s)));
    try {
      const res = await fetch(`/api/supervisors/${supervisor.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to update permissions");
      setSupervisors((list) => list.map((s) => (s.id === supervisor.id ? (data as SupervisorAccount) : s)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      await load();
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(supervisor: SupervisorAccount) {
    if (!window.confirm(`Delete supervisor "${supervisor.username}"?`)) {
      return;
    }
    setError(null);
    setMessage(null);
    setBusyId(supervisor.id);
    try {
      const res = await fetch(`/api/supervisors/${supervisor.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to delete supervisor");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="rounded-lg border border-gray-200 bg-white p-5 shadow-sm space-y-4">
      <div>
        <h2 className="text-base font-semibold text-gray-900">Supervisors</h2>
        <p className="mt-1 text-sm text-gray-500">
          For each of TimeMint, OT &amp; Work on holiday, Fixed Time Request, Allowance Report, and
          Mileage, grant this account a specific employee group (with an optional second group, e.g.
          "O&amp;M" + "Biomass"), every group ("All groups"), or none. Several accounts may share a
          group. The permissions below are independent toggles an admin picks per account — set
          them to match any position (e.g. ADMIN-HR, ADMIN-ACC, ADMIN-Project).
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <label className="text-xs font-medium text-gray-600">Username</label>
          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="e.g. peeraya"
            className="w-48 rounded-md border border-gray-300 px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-gray-400"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-xs font-medium text-gray-600">Password</label>
          <input
            type="text"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="At least 8 characters"
            className="w-48 rounded-md border border-gray-300 px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-gray-400"
          />
        </div>
        <label className="flex flex-col items-center gap-1">
          <span className="text-xs font-medium text-gray-600">Employees</span>
          <input
            type="checkbox"
            checked={newPermissions.can_manage_employees}
            onChange={(e) => setNewPermissions({ ...newPermissions, can_manage_employees: e.target.checked })}
            className="h-4 w-4 rounded border-gray-300"
          />
        </label>
        <label className="flex flex-col items-center gap-1">
          <span className="text-xs font-medium text-gray-600">Time Adj. &amp; OT History</span>
          <input
            type="checkbox"
            checked={newPermissions.can_manage_time_adjustment_history}
            onChange={(e) =>
              setNewPermissions({ ...newPermissions, can_manage_time_adjustment_history: e.target.checked })
            }
            className="h-4 w-4 rounded border-gray-300"
          />
        </label>
        <label className="flex flex-col items-center gap-1">
          <span className="text-xs font-medium text-gray-600">Delete Employee</span>
          <input
            type="checkbox"
            checked={newPermissions.can_delete_employees}
            onChange={(e) => setNewPermissions({ ...newPermissions, can_delete_employees: e.target.checked })}
            className="h-4 w-4 rounded border-gray-300"
          />
        </label>
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-gray-600">TimeMint</span>
          <AccessSelect
            value={newPermissions.timemint}
            groups={groups}
            onChange={(timemint) => setNewPermissions({ ...newPermissions, timemint })}
          />
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-gray-600">SheetOver Time</span>
          <AccessSelect
            value={newPermissions.ot}
            groups={groups}
            onChange={(ot) => setNewPermissions({ ...newPermissions, ot })}
          />
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-gray-600">Sheet fixed time request</span>
          <AccessSelect
            value={newPermissions.fixed_time}
            groups={groups}
            onChange={(fixed_time) => setNewPermissions({ ...newPermissions, fixed_time })}
          />
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-gray-600">Allowance</span>
          <AccessSelect
            value={newPermissions.allowance}
            groups={groups}
            onChange={(allowance) => setNewPermissions({ ...newPermissions, allowance })}
          />
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-gray-600">Mileage</span>
          <AccessSelect
            value={newPermissions.mileage}
            groups={groups}
            onChange={(mileage) => setNewPermissions({ ...newPermissions, mileage })}
          />
        </div>
        <button
          onClick={handleCreate}
          disabled={creating || !username.trim() || !password}
          className="rounded-md bg-gray-900 px-4 py-2 text-sm font-medium text-white hover:bg-gray-700 transition-colors disabled:opacity-50"
        >
          {creating ? "Adding..." : "Add supervisor"}
        </button>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}
      {message && <p className="text-sm text-green-700">{message}</p>}
      {loading && <p className="text-sm text-gray-500">Loading...</p>}

      {!loading && (
        <div className="rounded-md border border-gray-200">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left text-xs font-medium text-gray-600">
              <tr>
                <th className="px-3 py-2">Username</th>
                <th className="px-3 py-2 text-center">Employees</th>
                <th className="px-3 py-2 text-center">Time Adj. &amp; OT History</th>
                <th className="px-3 py-2 text-center">Delete Employee</th>
                <th className="px-3 py-2 text-center">TimeMint</th>
                <th className="px-3 py-2 text-center">SheetOver Time</th>
                <th className="px-3 py-2 text-center">Sheet fixed time request</th>
                <th className="px-3 py-2 text-center">Allowance</th>
                <th className="px-3 py-2 text-center">Mileage</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {supervisors.map((s) => (
                <tr key={s.id}>
                  <td className="px-3 py-2 font-mono text-gray-900">{s.username}</td>
                  <td className="px-3 py-2 text-center">
                    <input
                      type="checkbox"
                      checked={s.can_manage_employees}
                      disabled={busyId === s.id}
                      onChange={(e) => handlePermissionChange(s, { can_manage_employees: e.target.checked })}
                      className="h-4 w-4 rounded border-gray-300"
                    />
                  </td>
                  <td className="px-3 py-2 text-center">
                    <input
                      type="checkbox"
                      checked={s.can_manage_time_adjustment_history}
                      disabled={busyId === s.id}
                      onChange={(e) =>
                        handlePermissionChange(s, { can_manage_time_adjustment_history: e.target.checked })
                      }
                      className="h-4 w-4 rounded border-gray-300"
                    />
                  </td>
                  <td className="px-3 py-2 text-center">
                    <input
                      type="checkbox"
                      checked={s.can_delete_employees}
                      disabled={busyId === s.id}
                      onChange={(e) => handlePermissionChange(s, { can_delete_employees: e.target.checked })}
                      className="h-4 w-4 rounded border-gray-300"
                    />
                  </td>
                  <td className="px-3 py-2 text-center">
                    <AccessSelect
                      value={s.timemint}
                      groups={groups}
                      disabled={busyId === s.id}
                      onChange={(timemint) => handlePermissionChange(s, { timemint })}
                    />
                  </td>
                  <td className="px-3 py-2 text-center">
                    <AccessSelect
                      value={s.ot}
                      groups={groups}
                      disabled={busyId === s.id}
                      onChange={(ot) => handlePermissionChange(s, { ot })}
                    />
                  </td>
                  <td className="px-3 py-2 text-center">
                    <AccessSelect
                      value={s.fixed_time}
                      groups={groups}
                      disabled={busyId === s.id}
                      onChange={(fixed_time) => handlePermissionChange(s, { fixed_time })}
                    />
                  </td>
                  <td className="px-3 py-2 text-center">
                    <AccessSelect
                      value={s.allowance}
                      groups={groups}
                      disabled={busyId === s.id}
                      onChange={(allowance) => handlePermissionChange(s, { allowance })}
                    />
                  </td>
                  <td className="px-3 py-2 text-center">
                    <AccessSelect
                      value={s.mileage}
                      groups={groups}
                      disabled={busyId === s.id}
                      onChange={(mileage) => handlePermissionChange(s, { mileage })}
                    />
                  </td>
                  <td className="px-3 py-2 text-gray-500">
                    {!s.has_password && <span className="text-amber-700">no password</span>}
                    {s.locked && <span className="text-red-600">locked</span>}
                    {s.has_password && !s.locked && "ok"}
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    <button
                      onClick={() => handleResetPassword(s)}
                      disabled={busyId === s.id}
                      className="mr-4 text-xs text-gray-600 underline disabled:opacity-50"
                    >
                      Reset password
                    </button>
                    <button
                      onClick={() => handleDelete(s)}
                      disabled={busyId === s.id}
                      className="text-xs text-red-600 underline disabled:opacity-50"
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
              {supervisors.length === 0 && (
                <tr>
                  <td colSpan={11} className="px-3 py-4 text-center text-gray-400">
                    No supervisors yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
