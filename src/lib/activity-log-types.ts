// Shapes shared by the Manager's two logs (server and browser).

export interface ActivityPatient { name: string; udid: string | null; uhid: string | null }

export interface ActivityRow {
  id: string;
  /** When it happened; for edits saved many times in a row, the first save. */
  at: string;
  /** Last save of the same edit. */
  until: string | null;
  saves: number;
  userId: string;
  by: string;
  role: string;
  module: string;
  text: string;
  detail: string;
  patient: ActivityPatient | null;
  hospital: string | null;
}

export interface ActivityUser { id: string; name: string; role: string; active: boolean }
export interface UsersLog { rows: ActivityRow[]; users: ActivityUser[] }
