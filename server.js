const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '.env') });
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('./database');
const seed = require('./seed');

const app = express();
const PORT = process.env.PORT || 5000;
const JWT_SECRET = process.env.JWT_SECRET || 'HRMS_SUPER_SECRET_KEY_2026_SECURE';

app.use(cors());
app.use(express.json());

// ================= MIDDLEWARES =================
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Access token required' });

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ error: 'Invalid or expired token' });
    req.user = user;
    next();
  });
}

const VALID_MODULE_PERMS = [
  'attendance_tracking',
  'leave_cl_balance',
  'payroll_management',
  'reports_and_slips'
];

function normalizePermissions(rawPerms = []) {
  const mapped = [];
  (Array.isArray(rawPerms) ? rawPerms : []).forEach((p) => {
    if (p === 'attendance_tracking' || p === 'attendance_management' || p === 'breaks_lunch_tracking' || p === 'employee_management') {
      mapped.push('attendance_tracking');
    } else if (p === 'leave_cl_balance' || p === 'leave_management') {
      mapped.push('leave_cl_balance');
    } else if (p === 'payroll_management' || p === 'monthly_deductions_payroll' || p === 'pf_esi_calculating' || p === 'loans_advances') {
      mapped.push('payroll_management');
    } else if (p === 'reports_and_slips' || p === 'reports_management') {
      mapped.push('reports_and_slips');
    }
  });
  return Array.from(new Set(mapped)).filter((p) => VALID_MODULE_PERMS.includes(p));
}

function checkPermission(permissionKey) {
  return (req, res, next) => {
    if (req.user.role === 'super_admin') return next();
    const perms = req.user.permissions || [];
    
    // Check direct permission
    if (perms.includes(permissionKey)) return next();

    // Standardized permission alias mappings
    if (permissionKey === 'attendance_tracking' && (perms.includes('attendance_management') || perms.includes('breaks_lunch_tracking'))) return next();
    if (permissionKey === 'breaks_lunch_tracking' && (perms.includes('attendance_management') || perms.includes('attendance_tracking'))) return next();
    if (permissionKey === 'attendance_management' && (perms.includes('attendance_tracking') || perms.includes('breaks_lunch_tracking'))) return next();

    if (permissionKey === 'leave_cl_balance' && perms.includes('leave_management')) return next();
    if (permissionKey === 'leave_management' && perms.includes('leave_cl_balance')) return next();

    if (permissionKey === 'pf_esi_calculating' && perms.includes('payroll_management')) return next();
    if (permissionKey === 'monthly_deductions_payroll' && perms.includes('payroll_management')) return next();
    if (permissionKey === 'payroll_management' && (perms.includes('monthly_deductions_payroll') || perms.includes('pf_esi_calculating') || perms.includes('loans_advances'))) return next();

    if (permissionKey === 'loans_advances' && perms.includes('payroll_management')) return next();
    if (permissionKey === 'biometric_device_manager' && perms.includes('biometric_sync')) return next();
    if (permissionKey === 'reports_and_slips' && perms.includes('reports_management')) return next();

    return res.status(403).json({ error: `Forbidden: Missing '${permissionKey}' permission` });
  };
}

// ================= AUTH ROUTES =================
// 1. Login (Super Admin & Sub Admins)
app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'Username and password required' });

  db.get('SELECT * FROM users WHERE username = ?', [username], async (err, user) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!user) return res.status(401).json({ error: 'Invalid username or password' });

    const match = await bcrypt.compare(password, user.password);
    if (!match) return res.status(401).json({ error: 'Invalid username or password' });

    let perms = [];
    try {
      const parsed = JSON.parse(user.permissions || '[]');
      perms = user.role === 'super_admin' ? parsed : normalizePermissions(parsed);
    } catch (e) {
      perms = [];
    }

    const payload = {
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
      permissions: perms
    };

    const token = jwt.sign(payload, JWT_SECRET, { expiresIn: '24h' });
    res.json({ token, user: payload });
  });
});

// 2. Get current profile
app.get('/api/auth/me', authenticateToken, (req, res) => {
  res.json({ user: req.user });
});

// ================= DASHBOARD OVERVIEW (ALL ADMINS / EXECUTIVES) =================
app.get('/api/dashboard/overview', authenticateToken, (req, res) => {
  // Query total employees, active employees, total admins
  db.all('SELECT emp_code, name, designation, department, status, base_salary FROM employees', [], (err, emps) => {
    if (err) return res.status(500).json({ error: err.message });

    db.all('SELECT id, name, role FROM users WHERE role != ?', ['super_admin'], (err, subAdmins) => {
      if (err) return res.status(500).json({ error: err.message });

      // Get latest attendance snapshot (or specified date / today)
      // Pick the most recent date recorded in daily_attendance
      db.get('SELECT TOP 1 date FROM dbo.daily_attendance ORDER BY date DESC', [], (err, latestDateRow) => {
        if (err) return res.status(500).json({ error: err.message });

        const snapshotDate = latestDateRow ? latestDateRow.date : '2026-10-31';

        db.all(
          `SELECT da.*, e.name as emp_name, e.designation, e.department
           FROM daily_attendance da
           JOIN employees e ON da.emp_code = e.emp_code
           WHERE da.date = ?
           ORDER BY da.emp_code ASC`,
          [snapshotDate],
          (err, attendanceRows) => {
            if (err) return res.status(500).json({ error: err.message });

            // Count stats
            const totalEmployees = emps.length;
            const activeEmployees = emps.filter(e => e.status === 'Active').length;
            const adminTeamsCount = subAdmins.length;

            const presentToday = attendanceRows.filter(r => r.status === 'Present' || r.status === 'Half Day').length;
            const onLeaveToday = attendanceRows.filter(r => r.status === 'Leave' || r.status === 'Absent').length;
            const needAttention = attendanceRows.filter(r => r.less_duty_hours > 0 || r.status === 'Absent').length;

            // Month payroll estimate
            const totalMonthlyPayroll = emps.reduce((sum, e) => sum + (e.base_salary || 0), 0);

            res.json({
              snapshot_date: snapshotDate,
              stats: {
                total_employees: totalEmployees,
                active_employees: activeEmployees,
                admin_teams_count: adminTeamsCount,
                present_today: presentToday,
                on_leave_today: onLeaveToday,
                need_attention_count: needAttention,
                monthly_payroll_est: totalMonthlyPayroll,
                pending_payments_count: activeEmployees
              },
              recent_attendance: attendanceRows.map(r => ({
                emp_code: r.emp_code,
                name: r.emp_name,
                designation: r.designation,
                department: r.department,
                status: r.status,
                punch_in: r.in_time ? r.in_time.substring(0, 5) : '—',
                punch_out: r.out_time ? r.out_time.substring(0, 5) : '—',
                ot_hours: r.ot_hours,
                remarks: r.remarks
              }))
            });
          }
        );
      });
    });
  });
});

// ================= ADMIN MANAGEMENT (SUPER ADMIN ONLY) =================
// List all sub-admins
app.get('/api/admins', authenticateToken, (req, res) => {
  if (req.user.role !== 'super_admin') {
    return res.status(403).json({ error: 'Only Super Admin can manage sub-admins' });
  }
  db.all('SELECT id, username, name, role, permissions, created_at FROM users WHERE role != ?', ['super_admin'], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    const formatted = rows.map(r => ({
      ...r,
      permissions: normalizePermissions(JSON.parse(r.permissions || '[]'))
    }));
    res.json(formatted);
  });
});

const hasConsecutiveAlphaRepeat = (val) => /([A-Za-z])\1{3,}/i.test(String(val || ''));
const hasConsecutiveDigitRepeat = (val) => /(\d)\1{3,}/.test(String(val || ''));
const hasConsecutiveAlnumRepeat = (val) => /([A-Za-z0-9])\1{3,}/i.test(String(val || ''));
const hasMinThreeEmailAlpha = (email) => {
  const prefix = String(email || '').split('@')[0] || '';
  return (prefix.match(/[A-Za-z]/g) || []).length >= 3;
};

const validateEmployeePayload = (body, { requireCode = true } = {}) => {
  const {
    emp_code,
    name,
    designation,
    base_salary,
    phone,
    email,
    cl_balance,
    blood_group,
    emergency_contact,
    emergency_phone,
    emergency_relation,
    address,
    pan_number,
    aadhaar_number,
    pf_number,
    uan_number,
    esi_number,
    bank_name,
    account_number,
    ifsc_code,
    branch_name
  } = body || {};

  if (requireCode && (!emp_code || !String(emp_code).trim())) {
    return 'Employee Code is mandatory';
  }
  const cleanName = String(name || '').trim();
  if (!cleanName) {
    return 'Employee Full Name is mandatory';
  }
  if (!/^[A-Za-z]+(?:\s+[A-Za-z]+)*$/.test(cleanName)) {
    return 'Full Name must contain alphabets only';
  }
  if (hasConsecutiveAlphaRepeat(cleanName)) {
    return 'Full Name cannot contain the same character more than 3 times continuously';
  }
  if (designation && !/^[A-Za-z0-9\s]+$/.test(String(designation).trim())) {
    return 'Job Role must contain alphanumeric characters only';
  }
  if (!base_salary || !/^\d{1,6}$/.test(String(base_salary)) || Number(base_salary) <= 0) {
    return 'Base Salary must be 1 to 6 digits only';
  }
  if (phone && (!/^[6-9]\d{9}$/.test(String(phone)) || hasConsecutiveDigitRepeat(phone))) {
    return 'Phone number must be exact 10 digits starting with 6, 7, 8, or 9 and cannot repeat the same digit more than 3 times continuously';
  }
  if (email) {
    const cleanEmail = String(email).trim();
    const prefix = cleanEmail.split('@')[0] || '';
    if (!/^[A-Za-z0-9]+@gmail\.com$/.test(cleanEmail) || !hasMinThreeEmailAlpha(cleanEmail) || hasConsecutiveAlnumRepeat(prefix)) {
      return 'Official Email must have an alphanumeric prefix (min 3 alphabets, max 3 continuous identical chars) and end with @gmail.com';
    }
  }
  if (blood_group && !/^[A-Za-z]{1,2}[+-]$/.test(String(blood_group))) {
    return 'Blood Group must be max 2 alphabets followed by + or -';
  }
  if (emergency_phone && (!/^[6-9]\d{9}$/.test(String(emergency_phone)) || hasConsecutiveDigitRepeat(emergency_phone))) {
    return 'Emergency Contact number must be exact 10 digits starting with 6, 7, 8, or 9 and cannot repeat the same digit more than 3 times continuously';
  }
  if (emergency_relation) {
    const cleanRel = String(emergency_relation).trim();
    if (!/^[A-Za-z]+(?:\s+[A-Za-z]+)*$/.test(cleanRel) || hasConsecutiveAlphaRepeat(cleanRel)) {
      return 'Emergency Contact Relation must contain alphabets only with no character repeated more than 3 times continuously';
    }
  }
  if (!emergency_phone && emergency_contact && String(emergency_contact).trim()) {
    const match = String(emergency_contact).trim().match(/^(\d+)\s*(?:\(([^)]*)\))?$/);
    if (match) {
      if (!/^[6-9]\d{9}$/.test(match[1]) || hasConsecutiveDigitRepeat(match[1])) {
        return 'Emergency Contact number must be exact 10 digits starting with 6, 7, 8, or 9 and cannot repeat the same digit more than 3 times continuously';
      }
      if (match[2] && (!/^[A-Za-z]+(?:\s+[A-Za-z]+)*$/.test(match[2].trim()) || hasConsecutiveAlphaRepeat(match[2].trim()))) {
        return 'Emergency Contact Relation must contain alphabets only with no character repeated more than 3 times continuously';
      }
    }
  }
  if (address && !/^[A-Za-z0-9\s]+$/.test(String(address).trim())) {
    return 'Residential Address must contain alphanumeric characters only';
  }
  if (pan_number && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(String(pan_number))) {
    return 'PAN Number must follow ABCDE1234F format';
  }
  if (aadhaar_number && !/^\d{12}$/.test(String(aadhaar_number))) {
    return 'Aadhaar Number must be exact 12 digits';
  }
  if (pf_number && !/^[A-Z]{2}\/[A-Z]{3}\/\d{7}\/\d{3}\/\d{7}$/.test(String(pf_number))) {
    return 'PF Account Number must follow XX/XXX/0000000/000/0000000 format (e.g. MH/BAN/0000064/000/0000123)';
  }
  if (uan_number && !/^\d{12}$/.test(String(uan_number))) {
    return 'UAN must be exact 12 digits';
  }
  if (esi_number && !/^\d{10}$/.test(String(esi_number))) {
    return 'ESIC Insurance Number must be exact 10 digits';
  }
  if (cl_balance !== '' && cl_balance !== undefined && cl_balance !== null && !/^\d{2}$/.test(String(cl_balance))) {
    return 'Annual CL Balance must be exact 2 digits';
  }
  if (bank_name) {
    const cleanBank = String(bank_name).trim();
    if (!/^[A-Za-z]+(?:\s+[A-Za-z]+)*$/.test(cleanBank) || hasConsecutiveAlphaRepeat(cleanBank)) {
      return 'Bank Name must contain alphabets only with no character repeated more than 3 times continuously';
    }
  }
  if (account_number && !/^\d{9,18}$/.test(String(account_number))) {
    return 'Account Number must be 9 to 18 digits only';
  }
  if (ifsc_code && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(String(ifsc_code))) {
    return 'IFSC Code must be 11 chars: 4 uppercase letters, 0, and 6 alphanumeric characters';
  }
  if (branch_name) {
    const cleanBranch = String(branch_name).trim();
    if (!/^[A-Za-z]+(?:\s+[A-Za-z]+)*$/.test(cleanBranch) || hasConsecutiveAlphaRepeat(cleanBranch)) {
      return 'Branch Location must contain alphabets only with no character repeated more than 3 times continuously';
    }
  }
  return null;
};

// Create new Sub-Admin with granted permissions
app.post('/api/admins', authenticateToken, async (req, res) => {
  if (req.user.role !== 'super_admin') {
    return res.status(403).json({ error: 'Only Super Admin can create admins' });
  }
  const { username, password, name, permissions } = req.body;
  if (!username || !password || !name) {
    return res.status(400).json({ error: 'Username, password, and name are required' });
  }
  const cleanAdminName = String(name).trim();
  if (!/^[A-Za-z]+(?:\s+[A-Za-z]+)*$/.test(cleanAdminName) || hasConsecutiveAlphaRepeat(cleanAdminName)) {
    return res.status(400).json({ error: 'Admin Name must contain alphabets only with no character repeated more than 3 times continuously' });
  }
  const cleanUsername = String(username).trim();
  const adminPrefix = cleanUsername.split('@')[0] || '';
  if (!/^[A-Za-z0-9]+@gmail\.com$/.test(cleanUsername) || !hasMinThreeEmailAlpha(cleanUsername) || hasConsecutiveAlnumRepeat(adminPrefix)) {
    return res.status(400).json({ error: 'Mail ID must have an alphanumeric prefix (min 3 alphabets, max 3 continuous identical chars) and end with @gmail.com' });
  }

  const cleanPerms = normalizePermissions(permissions || []);
  const hashedPassword = await bcrypt.hash(password, 10);
  const permsString = JSON.stringify(cleanPerms);

  db.run(
    'INSERT INTO users (username, password, name, role, permissions) VALUES (?, ?, ?, ?, ?)',
    [username, hashedPassword, name, 'admin', permsString],
    function (err) {
      if (err) {
        if (err.message.includes('UNIQUE')) {
          return res.status(400).json({ error: 'Username already exists' });
        }
        return res.status(500).json({ error: err.message });
      }
      res.json({ id: this.lastID, username, name, role: 'admin', permissions: cleanPerms });
    }
  );
});

// Update sub-admin permissions or details
app.put('/api/admins/:id', authenticateToken, async (req, res) => {
  if (req.user.role !== 'super_admin') {
    return res.status(403).json({ error: 'Only Super Admin can update admin permissions' });
  }
  const { name, username, permissions, password } = req.body;
  const adminId = req.params.id;
  if (!name || !String(name).trim()) {
    return res.status(400).json({ error: 'Admin Name is required' });
  }
  const cleanAdminName = String(name).trim();
  if (!/^[A-Za-z]+(?:\s+[A-Za-z]+)*$/.test(cleanAdminName) || hasConsecutiveAlphaRepeat(cleanAdminName)) {
    return res.status(400).json({ error: 'Admin Name must contain alphabets only with no character repeated more than 3 times continuously' });
  }
  const cleanUser = String(username || '').trim();
  if (!cleanUser) {
    return res.status(400).json({ error: 'Official Mail ID is required' });
  }
  const adminEditPrefix = cleanUser.split('@')[0] || '';
  if (!/^[A-Za-z0-9]+@gmail\.com$/.test(cleanUser) || !hasMinThreeEmailAlpha(cleanUser) || hasConsecutiveAlnumRepeat(adminEditPrefix)) {
    return res.status(400).json({ error: 'Mail ID must have an alphanumeric prefix (min 3 alphabets, max 3 continuous identical chars) and end with @gmail.com' });
  }
  const cleanPerms = normalizePermissions(permissions || []);

  // Verify username unicity if changing username/email
  if (username) {
    const existing = await new Promise((resolve) => {
      db.get('SELECT id FROM users WHERE username = ? AND id != ?', [username.trim(), adminId], (err, row) => {
        resolve(row);
      });
    });
    if (existing) {
      return res.status(400).json({ error: `Username/Email '${username}' is already in use by another user` });
    }
  }

  if (password && password.trim() !== '') {
    const hashedPassword = await bcrypt.hash(password.trim(), 10);
    db.run(
      'UPDATE users SET name = ?, username = COALESCE(?, username), permissions = ?, password = ? WHERE id = ? AND role != ?',
      [name, username ? username.trim() : null, JSON.stringify(cleanPerms), hashedPassword, adminId, 'super_admin'],
      function (err) {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ success: true, updated: this.changes });
      }
    );
  } else {
    db.run(
      'UPDATE users SET name = ?, username = COALESCE(?, username), permissions = ? WHERE id = ? AND role != ?',
      [name, username ? username.trim() : null, JSON.stringify(cleanPerms), adminId, 'super_admin'],
      function (err) {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ success: true, updated: this.changes });
      }
    );
  }
});

// Delete sub-admin
app.delete('/api/admins/:id', authenticateToken, (req, res) => {
  if (req.user.role !== 'super_admin') {
    return res.status(403).json({ error: 'Only Super Admin can delete admins' });
  }
  db.run('DELETE FROM users WHERE id = ? AND role != ?', [req.params.id, 'super_admin'], function (err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ success: true, deleted: this.changes });
  });
});

// ================= EMPLOYEES =================
app.get('/api/employees', authenticateToken, (req, res) => {
  db.all('SELECT * FROM employees ORDER BY emp_code ASC', (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

app.post('/api/employees', authenticateToken, (req, res) => {
  const {
    emp_code,
    name,
    department,
    designation,
    date_of_joining,
    base_salary,
    phone,
    email,
    cl_balance,
    dob,
    gender,
    blood_group,
    emergency_contact,
    address,
    pan_number,
    aadhaar_number,
    pf_number,
    uan_number,
    esi_number,
    bank_name,
    account_number,
    ifsc_code,
    branch_name
  } = req.body;

  const validationError = validateEmployeePayload(req.body, { requireCode: true });
  if (validationError) {
    return res.status(400).json({ error: validationError });
  }

  db.run(
    `INSERT INTO employees 
     (emp_code, name, department, designation, date_of_joining, base_salary, phone, email, cl_balance, monthly_cl_quota, status,
      dob, gender, blood_group, emergency_contact, address, pan_number, aadhaar_number, pf_number, uan_number, esi_number,
      bank_name, account_number, ifsc_code, branch_name)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'Active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      emp_code.trim().toUpperCase(),
      name.trim(),
      department || 'Offset Press & Production',
      designation || '',
      date_of_joining || '',
      Number(base_salary) || 0,
      phone || '',
      email || '',
      cl_balance === '' || cl_balance === undefined || cl_balance === null ? 12 : Number(cl_balance),
      dob || '',
      gender || '',
      blood_group || '',
      emergency_contact || '',
      address || '',
      pan_number || '',
      aadhaar_number || '',
      pf_number || '',
      uan_number || '',
      esi_number || '',
      bank_name || '',
      account_number || '',
      ifsc_code || '',
      branch_name || ''
    ],
    async function (err) {
      if (err) {
        if (err.message.includes('UNIQUE')) {
          return res.status(400).json({ error: `Employee code '${emp_code}' is already assigned` });
        }
        return res.status(500).json({ error: err.message });
      }

      // Automatically initialize full attendance month records for the newly onboarded employee
      const daysInOctober = 31;
      const holidays = {
        '2026-10-02': 'Gandhi Jayanthi',
        '2026-10-10': 'Mahalaya Amavasye',
        '2026-10-17': 'Puja Holiday',
        '2026-10-20': 'Ayuda Pooja',
        '2026-10-21': 'Vijayadashami'
      };
      const dayNames = ['Thursday', 'Friday', 'Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday'];
      const upperCode = emp_code.trim().toUpperCase();

      try {
        for (let day = 1; day <= daysInOctober; day++) {
          const dayStr = day < 10 ? `0${day}` : `${day}`;
          const date = `2026-10-${dayStr}`;
          const dayName = dayNames[(day - 1) % 7];

          let inTime = null;
          let lunchOut = null;
          let lunchIn = null;
          let outTime = null;
          let lunchDur = 0;
          let norm = 9;
          let ot = 0;
          let less = 0;
          let status = 'Present';
          let remarks = '';

          if (holidays[date]) {
            status = 'Holiday';
            remarks = holidays[date];
            norm = 0;
          } else if (dayName === 'Sunday') {
            status = 'Sunday';
            remarks = 'Weekly Off';
            norm = 0;
          } else {
            inTime = '09:00:00 AM';
            lunchOut = '02:00:00 PM';
            lunchIn = '02:30:00 PM';
            outTime = '07:00:00 PM';
            lunchDur = 30;
          }

          await db.query(
            `IF EXISTS (SELECT 1 FROM dbo.daily_attendance WHERE emp_code = ? AND date = ?)
               UPDATE dbo.daily_attendance SET day_name = ?, in_time = ?, lunch_out = ?, lunch_in = ?, out_time = ?, lunch_duration_mins = ?, normal_duty_hrs = ?, actual_work_hrs = ?, ot_hours = ?, less_duty_hours = ?, status = ?, remarks = ?
               WHERE emp_code = ? AND date = ?
             ELSE
               INSERT INTO dbo.daily_attendance
               (emp_code, date, day_name, in_time, lunch_out, lunch_in, out_time, lunch_duration_mins, normal_duty_hrs, actual_work_hrs, ot_hours, less_duty_hours, status, remarks)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              upperCode, date,
              dayName, inTime, lunchOut, lunchIn, outTime, lunchDur, norm, norm, ot, less, status, remarks,
              upperCode, date,
              upperCode, date, dayName, inTime, lunchOut, lunchIn, outTime, lunchDur, norm, norm, ot, less, status, remarks
            ]
          );
        }
      } catch (attErr) {
        console.error('Error seeding attendance for new employee:', attErr.message);
      }

      res.json({ id: this.lastID, emp_code, name, message: 'Employee successfully onboarded with complete attendance profile' });
    }
  );
});

// Bulk Import Employees (Super Admin Only)
app.post('/api/employees/bulk-import', authenticateToken, async (req, res) => {
  if (req.user.role !== 'super_admin') {
    return res.status(403).json({ error: 'Access Denied: Only Super Admin can import employee sheets' });
  }

  const { employees } = req.body;
  if (!Array.isArray(employees) || employees.length === 0) {
    return res.status(400).json({ error: 'No employee records provided in import payload' });
  }

  let importedCount = 0;
  let errors = [];

  const daysInOctober = 31;
  const holidays = {
    '2026-10-02': 'Gandhi Jayanthi',
    '2026-10-10': 'Mahalaya Amavasye',
    '2026-10-17': 'Puja Holiday',
    '2026-10-20': 'Ayuda Pooja',
    '2026-10-21': 'Vijayadashami'
  };
  const dayNames = ['Thursday', 'Friday', 'Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday'];

  for (let index = 0; index < employees.length; index++) {
    const emp = employees[index];
    const code = (emp.emp_code || `EMP${100 + index}`).trim().toUpperCase();
    const name = (emp.name || 'Unnamed Employee').trim();
    const dept = emp.department || 'General Operations';
    const desig = emp.designation || 'Staff Associate';
    const doj = emp.date_of_joining || '2026-01-01';
    const salary = Number(emp.base_salary) || 15000;
    const phone = emp.phone || '';
    const email = emp.email || `${code.toLowerCase()}@hrms.corp`;
    const cl = Number(emp.cl_balance) || 12;

    try {
      await db.query(
        `IF EXISTS (SELECT 1 FROM dbo.employees WHERE emp_code = ?)
           UPDATE dbo.employees SET
             name = ?, department = ?, designation = ?, date_of_joining = ?, base_salary = ?,
             phone = ?, email = ?, cl_balance = ?, dob = ?, gender = ?, blood_group = ?,
             emergency_contact = ?, address = ?, pan_number = ?, aadhaar_number = ?,
             pf_number = ?, uan_number = ?, esi_number = ?, bank_name = ?,
             account_number = ?, ifsc_code = ?, branch_name = ?
           WHERE emp_code = ?
         ELSE
           INSERT INTO dbo.employees
           (emp_code, name, department, designation, date_of_joining, base_salary, phone, email, cl_balance, monthly_cl_quota, status,
            dob, gender, blood_group, emergency_contact, address, pan_number, aadhaar_number, pf_number, uan_number, esi_number,
            bank_name, account_number, ifsc_code, branch_name)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'Active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          code,
          name, dept, desig, doj, salary, phone, email, cl,
          emp.dob || '', emp.gender || 'Other', emp.blood_group || 'O+', emp.emergency_contact || '', emp.address || '',
          emp.pan_number || '', emp.aadhaar_number || '', emp.pf_number || '', emp.uan_number || '', emp.esi_number || '',
          emp.bank_name || '', emp.account_number || '', emp.ifsc_code || '', emp.branch_name || '',
          code,
          code, name, dept, desig, doj, salary, phone, email, cl,
          emp.dob || '', emp.gender || 'Other', emp.blood_group || 'O+', emp.emergency_contact || '', emp.address || '',
          emp.pan_number || '', emp.aadhaar_number || '', emp.pf_number || '', emp.uan_number || '', emp.esi_number || '',
          emp.bank_name || '', emp.account_number || '', emp.ifsc_code || '', emp.branch_name || ''
        ]
      );
      importedCount++;

      for (let day = 1; day <= daysInOctober; day++) {
        const dayStr = day < 10 ? `0${day}` : `${day}`;
        const date = `2026-10-${dayStr}`;
        const dayName = dayNames[(day - 1) % 7];
        let inTime = null, lunchOut = null, lunchIn = null, outTime = null, norm = 9, status = 'Present', remarks = '';
        if (holidays[date]) { status = 'Holiday'; remarks = holidays[date]; norm = 0; }
        else if (dayName === 'Sunday') { status = 'Sunday'; remarks = 'Weekly Off'; norm = 0; }
        else { inTime = '09:00:00 AM'; lunchOut = '02:00:00 PM'; lunchIn = '02:30:00 PM'; outTime = '07:00:00 PM'; }

        await db.query(
          `IF NOT EXISTS (SELECT 1 FROM dbo.daily_attendance WHERE emp_code = ? AND date = ?)
           INSERT INTO dbo.daily_attendance
           (emp_code, date, day_name, in_time, lunch_out, lunch_in, out_time, lunch_duration_mins, normal_duty_hrs, actual_work_hrs, ot_hours, less_duty_hours, status, remarks)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [code, date, code, date, dayName, inTime, lunchOut, lunchIn, outTime, 30, norm, norm, 0, 0, status, remarks]
        );
      }
    } catch (err) {
      errors.push(`Row ${index + 1} (${code}): ${err.message}`);
    }
  }

  res.json({
    success: true,
    message: `Successfully processed ${employees.length} records (${importedCount} saved, ${errors.length} failed)`,
    importedCount,
    errors
  });
});

// Update employee CL balance directly (Allowed for Super Admin or leave_cl_balance sub-admin)
app.patch('/api/employees/:emp_code/cl-balance', authenticateToken, (req, res) => {
  const perms = req.user.permissions || [];
  const allowed = req.user.role === 'super_admin' || perms.includes('leave_cl_balance') || perms.includes('leave_management');
  if (!allowed) {
    return res.status(403).json({ error: "Forbidden: Missing CL & Leave Balance permission" });
  }

  const { emp_code } = req.params;
  const { cl_balance } = req.body;
  if (cl_balance === undefined || isNaN(Number(cl_balance))) {
    return res.status(400).json({ error: "Valid cl_balance number is required" });
  }

  db.run(
    'UPDATE employees SET cl_balance = ? WHERE emp_code = ?',
    [Number(cl_balance), emp_code],
    function (err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ success: true, emp_code, cl_balance: Number(cl_balance) });
    }
  );
});

// Update employee details
app.put('/api/employees/:emp_code', authenticateToken, (req, res) => {
  const { emp_code } = req.params;
  const {
    name,
    department,
    designation,
    date_of_joining,
    base_salary,
    phone,
    email,
    cl_balance,
    status,
    dob,
    gender,
    blood_group,
    emergency_contact,
    address,
    pan_number,
    aadhaar_number,
    pf_number,
    uan_number,
    esi_number,
    bank_name,
    account_number,
    ifsc_code,
    branch_name
  } = req.body;

  const validationError = validateEmployeePayload(req.body, { requireCode: false });
  if (validationError) {
    return res.status(400).json({ error: validationError });
  }

  db.run(
    `UPDATE employees SET
      name = ?, department = ?, designation = ?, date_of_joining = ?, base_salary = ?,
      phone = ?, email = ?, cl_balance = ?, status = ?, dob = ?, gender = ?,
      blood_group = ?, emergency_contact = ?, address = ?, pan_number = ?,
      aadhaar_number = ?, pf_number = ?, uan_number = ?, esi_number = ?,
      bank_name = ?, account_number = ?, ifsc_code = ?, branch_name = ?
     WHERE emp_code = ?`,
    [
      name.trim(),
      department || 'General Operations',
      designation ? String(designation).trim() : '',
      date_of_joining || '',
      Number(base_salary) || 0,
      phone || '',
      email ? String(email).trim() : '',
      cl_balance === '' || cl_balance === undefined || cl_balance === null ? 0 : Number(cl_balance),
      status || 'Active',
      dob || '',
      gender || '',
      blood_group || '',
      emergency_contact || '',
      address ? String(address).trim() : '',
      pan_number || '',
      aadhaar_number || '',
      pf_number || '',
      uan_number || '',
      esi_number || '',
      bank_name ? String(bank_name).trim() : '',
      account_number || '',
      ifsc_code || '',
      branch_name ? String(branch_name).trim() : '',
      emp_code.toUpperCase()
    ],
    function (err) {
      if (err) return res.status(500).json({ error: err.message });
      if (this.changes === 0) return res.status(404).json({ error: 'Employee not found' });
      res.json({ success: true, message: 'Employee updated successfully', updated: this.changes });
    }
  );
});

// Toggle status / Deactivate / Delete employee
app.patch('/api/employees/:emp_code/status', authenticateToken, (req, res) => {
  const { emp_code } = req.params;
  const { status } = req.body; // 'Active' or 'Inactive'
  db.run(
    'UPDATE employees SET status = ? WHERE emp_code = ?',
    [status || 'Inactive', emp_code.toUpperCase()],
    function (err) {
      if (err) return res.status(500).json({ error: err.message });
      if (this.changes === 0) return res.status(404).json({ error: 'Employee not found' });
      res.json({ success: true, status: status || 'Inactive' });
    }
  );
});

app.delete('/api/employees/:emp_code', authenticateToken, (req, res) => {
  const { emp_code } = req.params;
  const code = emp_code.toUpperCase();
  // Clean up employee records
  db.run('DELETE FROM daily_attendance WHERE emp_code = ?', [code], (err) => {
    if (err) console.error('Error cleaning daily_attendance:', err.message);
  });
  db.run('DELETE FROM employee_loans WHERE emp_code = ?', [code], (err) => {
    if (err) console.error('Error cleaning employee_loans:', err.message);
  });
  db.run('DELETE FROM monthly_payroll WHERE emp_code = ?', [code], (err) => {
    if (err) console.error('Error cleaning monthly_payroll:', err.message);
  });
  db.run('DELETE FROM employees WHERE emp_code = ?', [code], function (err) {
    if (err) return res.status(500).json({ error: err.message });
    if (this.changes === 0) return res.status(404).json({ error: 'Employee not found' });
    res.json({ success: true, message: `Employee ${code} permanently deleted` });
  });
});

// ================= BIOMETRIC HARDWARE & PUNCH INGESTION =================
// List registered biometric machines
app.get('/api/biometric/devices', authenticateToken, checkPermission('biometric_device_manager'), (req, res) => {
  db.all('SELECT * FROM biometric_devices', (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

// Simulated auto-sync webhook / polling endpoint that connects to biometric machine
// In production, eSSL/ZKTeco pushes logs to this or an SDK daemon syncs punches
app.post('/api/biometric/sync', authenticateToken, async (req, res) => {
  const { device_id, punches } = req.body;
  const now = new Date();
  const timeStr = now.toLocaleTimeString('en-US', { hour12: true });
  const dateStr = now.toISOString().split('T')[0];

  const syncPunches = punches || [
    { emp_code: 'EMP101', punch_time: `${dateStr} ${timeStr}`, punch_type: 'IN' },
    { emp_code: 'EMP102', punch_time: `${dateStr} ${timeStr}`, punch_type: 'IN' },
    { emp_code: 'EMP103', punch_time: `${dateStr} ${timeStr}`, punch_type: 'IN' }
  ];

  try {
    for (const p of syncPunches) {
      await db.query(
        `INSERT INTO dbo.biometric_raw_punches (device_id, emp_code, punch_time, punch_type, source)
         VALUES (?, ?, ?, ?, 'biometric_device_sync')`,
        [device_id || 'DEVICE_MAIN_01', p.emp_code, p.punch_time, p.punch_type || 'AUTO']
      );
    }

    await db.query(`UPDATE dbo.biometric_devices SET last_sync_time = GETDATE() WHERE id = 1`);

    res.json({
      success: true,
      message: `Successfully synchronized ${syncPunches.length} punch records from Biometric Terminal`,
      synced_at: new Date().toISOString(),
      punches: syncPunches
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// View recent raw biometric punches
app.get('/api/biometric/raw-logs', authenticateToken, (req, res) => {
  db.all('SELECT TOP 50 * FROM dbo.biometric_raw_punches ORDER BY id DESC', (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

// ================= ATTENDANCE & BREAKS TRACKING =================
// Get monthly attendance sheet for an employee (Matches scanned format)
app.get('/api/attendance/monthly', authenticateToken, (req, res) => {
  const perms = req.user.permissions || [];
  const allowed = req.user.role === 'super_admin' ||
                  perms.includes('attendance_tracking') ||
                  perms.includes('breaks_lunch_tracking') ||
                  perms.includes('attendance_management') ||
                  perms.includes('leave_cl_balance') ||
                  perms.includes('leave_management') ||
                  perms.includes('payroll_management') ||
                  perms.includes('pf_esi_calculating') ||
                  perms.includes('monthly_deductions_payroll') ||
                  perms.includes('reports_and_slips');
  if (!allowed) {
    return res.status(403).json({ error: "Forbidden: Missing attendance access permissions" });
  }
  const { emp_code, month_year } = req.query; // e.g. EMP101, 2026-10
  if (!emp_code) return res.status(400).json({ error: 'emp_code is required' });

  const queryMonth = month_year || '2026-10';

  db.get('SELECT * FROM employees WHERE emp_code = ?', [emp_code], (err, emp) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!emp) return res.status(404).json({ error: 'Employee not found' });

    db.all(
      `SELECT * FROM daily_attendance WHERE emp_code = ? AND date LIKE ? ORDER BY date ASC`,
      [emp_code, `${queryMonth}%`],
      (err, records) => {
        if (err) return res.status(500).json({ error: err.message });

        // Calculate summary metrics exactly as seen at bottom of user's uploaded sheet!
        let totalOTMinutes = 0;
        let totalLessMinutes = 0;
        let presentDays = 0;
        let holidayDays = 0;
        let leaveDays = 0;
        let absentDays = 0;

        records.forEach(r => {
          totalOTMinutes += Math.round((r.ot_hours || 0) * 60);
          totalLessMinutes += Math.round((r.less_duty_hours || 0) * 60);

          if (r.status === 'Present' || r.status === 'Half Day') presentDays += (r.status === 'Half Day' ? 0.5 : 1);
          else if (r.status === 'Holiday') holidayDays += 1;
          else if (r.status === 'Leave') leaveDays += 1;
          else if (r.status === 'Absent') absentDays += 1;
        });

        const totalOTHrs = (totalOTMinutes / 60).toFixed(2);
        const totalLessHrs = (totalLessMinutes / 60).toFixed(2);
        const balanceOTHrs = (totalOTMinutes / 60 - totalLessMinutes / 60).toFixed(2);

        res.json({
          employee: emp,
          month_year: queryMonth,
          records,
          summary: {
            total_records: records.length,
            present_days: presentDays,
            holiday_days: holidayDays,
            leave_days: leaveDays,
            absent_days: absentDays,
            total_ot_hours: totalOTHrs,
            total_less_duty_hours: totalLessHrs,
            balance_ot_hours: balanceOTHrs,
            cl_balance: emp.cl_balance
          }
        });
      }
    );
  });
});

// Update or manually adjust single day punches (Punch In, Lunch Out, Lunch In, Punch Out)
// Allowed for Super Admin or admins with attendance_tracking or breaks_lunch_tracking permissions
app.post('/api/attendance/update-day', authenticateToken, (req, res) => {
  const perms = req.user.permissions || [];
  const allowed = req.user.role === 'super_admin' ||
                  perms.includes('breaks_lunch_tracking') ||
                  perms.includes('attendance_management') ||
                  perms.includes('attendance_tracking');
  if (!allowed) {
    return res.status(403).json({ error: "Forbidden: Missing attendance modification permissions" });
  }

  const {
    emp_code,
    date,
    day_name,
    in_time,
    lunch_out,
    lunch_in,
    out_time,
    lunch_duration_mins,
    normal_duty_hrs,
    ot_hours,
    less_duty_hours,
    status,
    remarks
  } = req.body;

  if (remarks && String(remarks).trim() && !/^[A-Za-z0-9\s]+$/.test(String(remarks).trim())) {
    return res.status(400).json({ error: 'Remarks must not contain special characters (alphanumeric and spaces only)' });
  }

  db.run(
    `IF EXISTS (SELECT 1 FROM dbo.daily_attendance WHERE emp_code = ? AND date = ?)
       UPDATE dbo.daily_attendance SET
         day_name = ?,
         in_time = ?,
         lunch_out = ?,
         lunch_in = ?,
         out_time = ?,
         lunch_duration_mins = ?,
         normal_duty_hrs = ?,
         ot_hours = ?,
         less_duty_hours = ?,
         status = ?,
         remarks = ?
       WHERE emp_code = ? AND date = ?
     ELSE
       INSERT INTO dbo.daily_attendance
       (emp_code, date, day_name, in_time, lunch_out, lunch_in, out_time, lunch_duration_mins, normal_duty_hrs, ot_hours, less_duty_hours, status, remarks)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      emp_code,
      date,
      day_name,
      in_time,
      lunch_out,
      lunch_in,
      out_time,
      lunch_duration_mins || 0,
      normal_duty_hrs || 9,
      ot_hours || 0,
      less_duty_hours || 0,
      status || 'Present',
      remarks || '',
      emp_code,
      date,
      emp_code,
      date,
      day_name,
      in_time,
      lunch_out,
      lunch_in,
      out_time,
      lunch_duration_mins || 0,
      normal_duty_hrs || 9,
      ot_hours || 0,
      less_duty_hours || 0,
      status || 'Present',
      remarks || ''
    ],
    function (err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ success: true, message: 'Attendance record updated successfully' });
    }
  );
});

// ================= COMPANY & GOVERNMENT HOLIDAYS CALENDAR =================
// View holidays: accessible to all authenticated users
app.get('/api/holidays', authenticateToken, (req, res) => {
  db.all('SELECT * FROM company_holidays ORDER BY date ASC', (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

// Add / Edit Holiday: Strictly restricted to Super Admin only
app.post('/api/holidays', authenticateToken, (req, res) => {
  if (req.user.role !== 'super_admin') {
    return res.status(403).json({ error: 'Access Denied: Only Super Admin can manage holiday calendar' });
  }
  const { date, title, type, description } = req.body;
  if (!date || !title || !String(title).trim()) return res.status(400).json({ error: 'Date and Holiday Title are required' });
  const cleanTitle = String(title).trim();
  if (!/^[A-Za-z]+(?:\s+[A-Za-z]+)*$/.test(cleanTitle) || hasConsecutiveAlphaRepeat(cleanTitle)) {
    return res.status(400).json({ error: 'Holiday Title must contain alphabets only with no character repeated more than 3 times continuously' });
  }
  if (description && String(description).trim() && !/^[A-Za-z0-9\s]+$/.test(String(description).trim())) {
    return res.status(400).json({ error: 'Description / Reason must not contain special characters' });
  }

  db.run(
    `IF EXISTS (SELECT 1 FROM dbo.company_holidays WHERE date = ?)
       UPDATE dbo.company_holidays SET
         title = ?,
         type = ?,
         description = ?
       WHERE date = ?
     ELSE
       INSERT INTO dbo.company_holidays (date, title, type, description)
       VALUES (?, ?, ?, ?)`,
    [
      date,
      title,
      type || 'Company Holiday',
      description || '',
      date,
      date,
      title,
      type || 'Company Holiday',
      description || ''
    ],
    function (err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ success: true, message: 'Holiday saved successfully' });
    }
  );
});

// Delete Holiday: Strictly restricted to Super Admin only
app.delete('/api/holidays/:id', authenticateToken, (req, res) => {
  if (req.user.role !== 'super_admin') {
    return res.status(403).json({ error: 'Access Denied: Only Super Admin can delete holidays' });
  }
  db.run('DELETE FROM company_holidays WHERE id = ?', [req.params.id], function (err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ success: true, message: 'Holiday deleted successfully' });
  });
});

// ================= LOANS & ADVANCES =================
// View all loans: Accessible to Super Admin and any Admin who has the 'loans_advances' permission
app.get('/api/loans', authenticateToken, checkPermission('loans_advances'), (req, res) => {
  db.all(
    `SELECT l.*, e.name as emp_name, e.department, e.base_salary
     FROM employee_loans l
     JOIN employees e ON l.emp_code = e.emp_code
     ORDER BY l.id DESC`,
    (err, rows) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(rows);
    }
  );
});

// Issue new loan / salary advance
app.post('/api/loans', authenticateToken, checkPermission('loans_advances'), (req, res) => {
  const { emp_code, loan_type, total_amount, monthly_deduction, tenure_months, start_month } = req.body;
  if (!emp_code || !total_amount || !monthly_deduction) {
    return res.status(400).json({ error: 'Missing required loan fields' });
  }

  db.run(
    `INSERT INTO employee_loans (emp_code, loan_type, total_amount, monthly_deduction, tenure_months, remaining_balance, start_month, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'Active')`,
    [emp_code, loan_type || 'Loan', total_amount, monthly_deduction, tenure_months || 1, total_amount, start_month || '2026-10'],
    function (err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ id: this.lastID, success: true });
    }
  );
});

// Clear / Repay Loan (Full or Partial Clearance)
// When a loan balance reaches 0 or is marked cleared, its status transitions to 'Closed'
// and no further salary deductions occur in payroll calculation or slips.
app.post('/api/loans/:id/clear', authenticateToken, checkPermission('loans_advances'), (req, res) => {
  const loanId = req.params.id;
  const { payment_amount, clear_full } = req.body;

  db.get('SELECT * FROM employee_loans WHERE id = ?', [loanId], (err, loan) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!loan) return res.status(404).json({ error: 'Loan record not found' });

    let newBalance = 0;
    let newStatus = 'Closed';

    if (!clear_full && payment_amount && payment_amount < loan.remaining_balance) {
      newBalance = Math.max(0, loan.remaining_balance - Number(payment_amount));
      newStatus = newBalance <= 0 ? 'Closed' : 'Active';
    }

    db.run(
      'UPDATE employee_loans SET remaining_balance = ?, status = ? WHERE id = ?',
      [newBalance, newStatus, loanId],
      function (uErr) {
        if (uErr) return res.status(500).json({ error: uErr.message });
        res.json({
          success: true,
          message: newStatus === 'Closed'
            ? `Loan successfully CLEARED in full! Status updated to Closed and salary deductions stopped for ${loan.emp_code}.`
            : `Payment of ₹${payment_amount} recorded. Remaining balance: ₹${newBalance}.`,
          loan: {
            ...loan,
            remaining_balance: newBalance,
            status: newStatus
          }
        });
      }
    );
  });
});

// ================= MONTHLY PAYROLL & MANUAL DEDUCTIONS RUN =================
// Calculate and Preview Payroll for specified month (Accessible to Super Admin and any Admin who can view slips/payroll)
app.get('/api/payroll/calculate', authenticateToken, (req, res) => {
  const perms = req.user.permissions || [];
  const allowed = req.user.role === 'super_admin' ||
                  perms.includes('payroll_management') ||
                  perms.includes('monthly_deductions_payroll') ||
                  perms.includes('pf_esi_calculating') ||
                  perms.includes('reports_and_slips') ||
                  perms.includes('attendance_tracking');
  if (!allowed) {
    return res.status(403).json({ error: "Forbidden: Missing permissions to view payroll slips" });
  }
  const { emp_code, month_year } = req.query; // e.g. EMP101, 2026-10
  if (!emp_code || !month_year) return res.status(400).json({ error: 'emp_code and month_year are required' });

  db.get('SELECT * FROM employees WHERE emp_code = ?', [emp_code], (err, emp) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!emp) return res.status(404).json({ error: 'Employee not found' });

    // Fetch attendance records for this month
    db.all(
      `SELECT * FROM daily_attendance WHERE emp_code = ? AND date LIKE ?`,
      [emp_code, `${month_year}%`],
      (err, attendanceRows) => {
        if (err) return res.status(500).json({ error: err.message });

        let presentDays = 0;
        let holidays = 0;
        let sundays = 0;
        let leaveDays = 0;
        let absentDays = 0;
        let totalOTMinutes = 0;
        let totalLessMinutes = 0;

        attendanceRows.forEach(r => {
          if (r.status === 'Present') presentDays += 1;
          else if (r.status === 'Half Day') presentDays += 0.5;
          else if (r.status === 'Holiday') holidays += 1;
          else if (r.status === 'Sunday') sundays += 1;
          else if (r.status === 'Leave') leaveDays += 1;
          else if (r.status === 'Absent') absentDays += 1;

          totalOTMinutes += Math.round((r.ot_hours || 0) * 60);
          totalLessMinutes += Math.round((r.less_duty_hours || 0) * 60);
        });

        // Determine total days in month
        const [y, m] = month_year.split('-').map(Number);
        const daysInMonth = new Date(y, m, 0).getDate();

        // Standard fixed base salary
        const baseSalary = emp.base_salary;
        const dailyRate = +(baseSalary / daysInMonth).toFixed(2);
        const hourlyRate = +(dailyRate / 9.0).toFixed(2);

        // --- 1 CL PER MONTH POLICY & LOP (LOSS OF PAY) DEDUCTION ---
        // Each employee is allotted exactly 1 Casual Leave (CL) per month.
        // Leaves beyond 1 CL + any direct unexcused absences are classified as LOP (Loss of Pay).
        const monthlyAllowedCL = 1;
        const paidCLTaken = Math.min(leaveDays, monthlyAllowedCL);
        const excessLeaveDays = Math.max(0, leaveDays - monthlyAllowedCL);
        const totalLOPDays = excessLeaveDays + absentDays;
        const lopDeduction = +(totalLOPDays * dailyRate).toFixed(2);

        // --- OVERTIME (OT) INCENTIVE / COMMISSION STRUCTURE ---
        // Extra hours beyond normal duty (9:00 AM - 7:00 PM) are logged as OT.
        // At office level, OT is paid out at an incentive rate (standard 1.25x hourly rate or office commission tier)
        const otHours = +(totalOTMinutes / 60).toFixed(2);
        const lessDutyHours = +(totalLessMinutes / 60).toFixed(2);
        const otHourlyRate = +(hourlyRate * 1.25).toFixed(2); // 1.25x incentive rate for extra hours
        const otAmount = +(otHours * otHourlyRate).toFixed(2);
        const lessDutyDeduction = +(lessDutyHours * hourlyRate).toFixed(2);

        // Statutory Deductions:
        // PF (Provident Fund): 12% of basic
        // ESI: 0.75% of gross if applicable
        const pfDeduction = +(baseSalary * 0.12).toFixed(2);
        const esiDeduction = baseSalary <= 21000 ? +(baseSalary * 0.0075).toFixed(2) : 0;

        // Fetch active loans applicable for this month (start_month <= payroll month)
        db.all(
          `SELECT * FROM employee_loans WHERE emp_code = ? AND status = 'Active' AND remaining_balance > 0 AND start_month <= ?`,
          [emp_code, month_year],
          (err, loans) => {
            if (err) return res.status(500).json({ error: err.message });

            let totalLoanDeduction = 0;
            loans.forEach(l => {
              const deductionThisMonth = Math.min(l.monthly_deduction, l.remaining_balance);
              totalLoanDeduction += deductionThisMonth;
            });

            // Net Payable calculation:
            // Base Salary (fixed) + Overtime Commission - Less Duty - PF - ESI - Loan/Advance - LOP Deduction
            const totalDeductions = +(pfDeduction + esiDeduction + totalLoanDeduction + lessDutyDeduction + lopDeduction).toFixed(2);
            const grossEarnings = +(baseSalary + otAmount).toFixed(2);
            const netPayable = +(grossEarnings - totalDeductions).toFixed(2);

            res.json({
              employee: emp,
              month_year,
              daysInMonth,
              stats: {
                presentDays,
                holidays,
                sundays,
                leaveDays,
                absentDays,
                monthlyAllowedCL,
                paidCLTaken,
                totalLOPDays,
                otHours,
                lessDutyHours
              },
              breakdown: {
                baseSalary,
                dailyRate,
                hourlyRate,
                otHourlyRate,
                otAmount,
                grossEarnings,
                pfDeduction,
                esiDeduction,
                loanAdvanceDeduction: totalLoanDeduction,
                lessDutyDeduction,
                lopDeduction,
                totalDeductions,
                netPayable: Math.max(0, netPayable)
              },
              loans
            });
          }
        );
      }
    );
  });
});

// Finalize & Store Month End Payroll Deduction Records (Manual Action by Admin/Super Admin)
app.post('/api/payroll/finalize', authenticateToken, (req, res) => {
  const perms = req.user.permissions || [];
  const allowed = req.user.role === 'super_admin' || perms.includes('monthly_deductions_payroll') || perms.includes('pf_esi_calculating') || perms.includes('payroll_management');
  if (!allowed) {
    return res.status(403).json({ error: 'Forbidden: Missing payroll finalization permissions' });
  }
  const {
    emp_code,
    month_year,
    base_salary,
    total_days_in_month,
    working_days,
    present_days,
    holidays,
    sundays,
    leave_days,
    absent_days,
    total_ot_hours,
    total_less_duty_hours,
    ot_amount,
    less_duty_deduction,
    pf_deduction,
    esi_deduction,
    loan_advance_deduction,
    other_deductions,
    net_payable_salary
  } = req.body;

  const generatedBy = req.user.name + ` (${req.user.role})`;

  db.run(
    `IF EXISTS (SELECT 1 FROM dbo.monthly_payroll WHERE emp_code = ? AND month_year = ?)
       UPDATE dbo.monthly_payroll SET
         base_salary = ?,
         present_days = ?,
         holidays = ?,
         leave_days = ?,
         absent_days = ?,
         total_ot_hours = ?,
         total_less_duty_hours = ?,
         ot_amount = ?,
         less_duty_deduction = ?,
         pf_deduction = ?,
         esi_deduction = ?,
         loan_advance_deduction = ?,
         other_deductions = ?,
         net_payable_salary = ?,
         generated_by = ?,
         generated_at = GETDATE()
       WHERE emp_code = ? AND month_year = ?
     ELSE
       INSERT INTO dbo.monthly_payroll
       (emp_code, month_year, base_salary, total_days_in_month, working_days, present_days, holidays, sundays, leave_days, absent_days,
        total_ot_hours, total_less_duty_hours, ot_amount, less_duty_deduction, pf_deduction, esi_deduction, loan_advance_deduction,
        other_deductions, net_payable_salary, generated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      emp_code,
      month_year,
      base_salary,
      present_days,
      holidays,
      leave_days,
      absent_days,
      total_ot_hours,
      total_less_duty_hours,
      ot_amount,
      less_duty_deduction,
      pf_deduction,
      esi_deduction,
      loan_advance_deduction,
      other_deductions || 0,
      net_payable_salary,
      generatedBy,
      emp_code,
      month_year,
      emp_code,
      month_year,
      base_salary,
      total_days_in_month || 31,
      working_days || 26,
      present_days,
      holidays,
      sundays,
      leave_days,
      absent_days,
      total_ot_hours,
      total_less_duty_hours,
      ot_amount,
      less_duty_deduction,
      pf_deduction,
      esi_deduction,
      loan_advance_deduction,
      other_deductions || 0,
      net_payable_salary,
      generatedBy
    ],
    function (err) {
      if (err) return res.status(500).json({ error: err.message });

      // Deduct from active loans if deduction applied
      if (loan_advance_deduction > 0) {
        db.all(
          `SELECT * FROM employee_loans WHERE emp_code = ? AND status = 'Active' AND remaining_balance > 0`,
          [emp_code],
          (lErr, loans) => {
            if (!lErr && loans) {
              loans.forEach(loan => {
                const deduction = Math.min(loan.monthly_deduction, loan.remaining_balance);
                const newBalance = loan.remaining_balance - deduction;
                const status = newBalance <= 0 ? 'Closed' : 'Active';
                db.run('UPDATE employee_loans SET remaining_balance = ?, status = ? WHERE id = ?', [newBalance, status, loan.id]);
              });
            }
          }
        );
      }

      res.json({
        success: true,
        message: `Salary slip and payroll stored successfully for ${emp_code} (${month_year})`,
        payroll_id: this.lastID
      });
    }
  );
});

// Fetch stored payroll history for employee
app.get('/api/payroll/history', authenticateToken, (req, res) => {
  const perms = req.user.permissions || [];
  const allowed = req.user.role === 'super_admin' ||
                  perms.includes('payroll_management') ||
                  perms.includes('monthly_deductions_payroll') ||
                  perms.includes('pf_esi_calculating');
  if (!allowed) {
    return res.status(403).json({ error: "Forbidden: Missing payroll permissions" });
  }
  const { emp_code } = req.query;
  let sql = `
    SELECT p.*, e.name as emp_name, e.department, e.designation
    FROM monthly_payroll p
    JOIN employees e ON p.emp_code = e.emp_code
  `;
  const params = [];
  if (emp_code) {
    sql += ` WHERE p.emp_code = ?`;
    params.push(emp_code);
  }
  sql += ` ORDER BY p.month_year DESC, p.id DESC`;

  db.all(sql, params, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

(async () => {
  try {
    await db.ready;
    await seed();
    app.listen(PORT, () => {
      console.log(`HRMS Backend Server running on port ${PORT} (MS SQL Server connected)`);
    });
  } catch (err) {
    console.error('Startup failed due to MS SQL Server connection error:', err.message);
    process.exit(1);
  }
})();
