const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.resolve(__dirname, '.env') });
const sql = require('mssql');

const sqlConfig = {
  user: process.env.DB_USER || 'sa',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_DATABASE || 'HRMS',
  server: process.env.DB_SERVER || 'localhost',
  port: parseInt(process.env.DB_PORT || '1433', 10),
  pool: {
    max: 15,
    min: 1,
    idleTimeoutMillis: 30000
  },
  options: {
    encrypt: process.env.DB_ENCRYPT === 'true',
    trustServerCertificate: process.env.DB_TRUST_SERVER_CERTIFICATE !== 'false',
    enableArithAbort: true
  }
};

let pool = null;

/**
 * Converts positional `?` placeholders to T-SQL `@p0, @p1, ...`
 * ignoring `?` inside single-quoted string literals.
 */
function convertPlaceholders(queryText) {
  let index = 0;
  let inString = false;
  let out = '';
  for (let i = 0; i < queryText.length; i++) {
    const ch = queryText[i];
    if (ch === "'") {
      if (inString && queryText[i + 1] === "'") {
        out += "''";
        i++;
        continue;
      }
      inString = !inString;
      out += ch;
    } else if (ch === '?' && !inString) {
      out += `@p${index++}`;
    } else {
      out += ch;
    }
  }
  return out;
}

function bindParams(request, params = []) {
  params.forEach((val, idx) => {
    request.input(`p${idx}`, val === undefined ? null : val);
  });
}

function normalizeSqlError(err) {
  if (!err) return err;
  if (err.number === 2627 || err.number === 2601) {
    err.message = `UNIQUE constraint failed: ${err.message}`;
  }
  return err;
}

async function createTables(activePool) {
  const schemaDDL = `
    IF OBJECT_ID(N'dbo.users', N'U') IS NULL
    CREATE TABLE dbo.users (
      id INT IDENTITY(1,1) PRIMARY KEY,
      username NVARCHAR(255) NOT NULL UNIQUE,
      password NVARCHAR(255) NOT NULL,
      name NVARCHAR(255) NOT NULL,
      role NVARCHAR(50) NOT NULL DEFAULT 'admin',
      permissions NVARCHAR(MAX) NULL,
      created_at DATETIME2 NOT NULL DEFAULT GETDATE()
    );

    IF OBJECT_ID(N'dbo.employees', N'U') IS NULL
    CREATE TABLE dbo.employees (
      id INT IDENTITY(1,1) PRIMARY KEY,
      emp_code NVARCHAR(50) NOT NULL UNIQUE,
      name NVARCHAR(255) NOT NULL,
      department NVARCHAR(150) NULL,
      designation NVARCHAR(150) NULL,
      date_of_joining NVARCHAR(50) NULL,
      base_salary FLOAT NOT NULL DEFAULT 0,
      phone NVARCHAR(50) NULL,
      email NVARCHAR(255) NULL,
      cl_balance FLOAT NOT NULL DEFAULT 12,
      monthly_cl_quota FLOAT NOT NULL DEFAULT 1,
      status NVARCHAR(50) NOT NULL DEFAULT 'Active',
      dob NVARCHAR(50) NULL,
      gender NVARCHAR(50) NULL,
      blood_group NVARCHAR(20) NULL,
      emergency_contact NVARCHAR(255) NULL,
      address NVARCHAR(MAX) NULL,
      pan_number NVARCHAR(50) NULL,
      aadhaar_number NVARCHAR(50) NULL,
      pf_number NVARCHAR(100) NULL,
      uan_number NVARCHAR(100) NULL,
      esi_number NVARCHAR(100) NULL,
      bank_name NVARCHAR(150) NULL,
      account_number NVARCHAR(100) NULL,
      ifsc_code NVARCHAR(50) NULL,
      branch_name NVARCHAR(150) NULL
    );

    IF OBJECT_ID(N'dbo.biometric_raw_punches', N'U') IS NULL
    CREATE TABLE dbo.biometric_raw_punches (
      id INT IDENTITY(1,1) PRIMARY KEY,
      device_id NVARCHAR(100) NOT NULL DEFAULT 'DEVICE_MAIN_01',
      emp_code NVARCHAR(50) NOT NULL,
      punch_time NVARCHAR(100) NOT NULL,
      punch_type NVARCHAR(50) NULL,
      source NVARCHAR(100) NOT NULL DEFAULT 'biometric_device_sync',
      created_at DATETIME2 NOT NULL DEFAULT GETDATE()
    );

    IF OBJECT_ID(N'dbo.daily_attendance', N'U') IS NULL
    CREATE TABLE dbo.daily_attendance (
      id INT IDENTITY(1,1) PRIMARY KEY,
      emp_code NVARCHAR(50) NOT NULL,
      date NVARCHAR(20) NOT NULL,
      day_name NVARCHAR(30) NOT NULL,
      in_time NVARCHAR(50) NULL,
      lunch_out NVARCHAR(50) NULL,
      lunch_in NVARCHAR(50) NULL,
      out_time NVARCHAR(50) NULL,
      lunch_duration_mins INT NOT NULL DEFAULT 0,
      normal_duty_hrs FLOAT NOT NULL DEFAULT 9.0,
      actual_work_hrs FLOAT NOT NULL DEFAULT 0,
      ot_hours FLOAT NOT NULL DEFAULT 0,
      less_duty_hours FLOAT NOT NULL DEFAULT 0,
      status NVARCHAR(50) NOT NULL DEFAULT 'Present',
      remarks NVARCHAR(500) NULL,
      CONSTRAINT UQ_daily_attendance_emp_date UNIQUE (emp_code, date)
    );

    IF OBJECT_ID(N'dbo.employee_loans', N'U') IS NULL
    CREATE TABLE dbo.employee_loans (
      id INT IDENTITY(1,1) PRIMARY KEY,
      emp_code NVARCHAR(50) NOT NULL,
      loan_type NVARCHAR(100) NOT NULL DEFAULT 'Loan',
      total_amount FLOAT NOT NULL,
      monthly_deduction FLOAT NOT NULL,
      tenure_months INT NOT NULL,
      remaining_balance FLOAT NOT NULL,
      start_month NVARCHAR(20) NOT NULL,
      status NVARCHAR(50) NOT NULL DEFAULT 'Active',
      created_at DATETIME2 NOT NULL DEFAULT GETDATE()
    );

    IF OBJECT_ID(N'dbo.monthly_payroll', N'U') IS NULL
    CREATE TABLE dbo.monthly_payroll (
      id INT IDENTITY(1,1) PRIMARY KEY,
      emp_code NVARCHAR(50) NOT NULL,
      month_year NVARCHAR(20) NOT NULL,
      base_salary FLOAT NOT NULL,
      total_days_in_month INT NOT NULL,
      working_days INT NOT NULL,
      present_days FLOAT NOT NULL,
      holidays INT NOT NULL,
      sundays INT NOT NULL,
      leave_days FLOAT NOT NULL,
      absent_days FLOAT NOT NULL,
      total_ot_hours FLOAT NOT NULL DEFAULT 0,
      total_less_duty_hours FLOAT NOT NULL DEFAULT 0,
      ot_amount FLOAT NOT NULL DEFAULT 0,
      less_duty_deduction FLOAT NOT NULL DEFAULT 0,
      pf_deduction FLOAT NOT NULL DEFAULT 0,
      esi_deduction FLOAT NOT NULL DEFAULT 0,
      loan_advance_deduction FLOAT NOT NULL DEFAULT 0,
      other_deductions FLOAT NOT NULL DEFAULT 0,
      net_payable_salary FLOAT NOT NULL,
      generated_by NVARCHAR(255) NOT NULL,
      generated_at DATETIME2 NOT NULL DEFAULT GETDATE(),
      payment_status NVARCHAR(50) NOT NULL DEFAULT 'Generated',
      CONSTRAINT UQ_monthly_payroll_emp_month UNIQUE (emp_code, month_year)
    );

    IF OBJECT_ID(N'dbo.biometric_devices', N'U') IS NULL
    CREATE TABLE dbo.biometric_devices (
      id INT IDENTITY(1,1) PRIMARY KEY,
      device_name NVARCHAR(255) NOT NULL,
      device_ip NVARCHAR(100) NOT NULL,
      port INT NOT NULL DEFAULT 4370,
      location NVARCHAR(255) NULL,
      status NVARCHAR(50) NOT NULL DEFAULT 'Online',
      auto_sync_interval_mins INT NOT NULL DEFAULT 1,
      last_sync_time DATETIME2 NULL
    );

    IF OBJECT_ID(N'dbo.company_holidays', N'U') IS NULL
    CREATE TABLE dbo.company_holidays (
      id INT IDENTITY(1,1) PRIMARY KEY,
      date NVARCHAR(20) NOT NULL UNIQUE,
      title NVARCHAR(255) NOT NULL,
      type NVARCHAR(100) NOT NULL DEFAULT 'Government / Gazetted',
      description NVARCHAR(500) NULL,
      created_at DATETIME2 NOT NULL DEFAULT GETDATE()
    );
  `;

  await activePool.request().query(schemaDDL);
  console.log('Verified/Created all 8 HRMS tables in MS SQL Server.');
}

async function seedDefaultHolidays(activePool) {
  const countRes = await activePool.request().query('SELECT COUNT(*) AS count FROM dbo.company_holidays');
  if (countRes.recordset[0].count === 0) {
    const holidays = [
      ['2026-10-02', 'Gandhi Jayanthi', 'National Gazetted', 'National Holiday celebrating Mahatma Gandhi'],
      ['2026-10-10', 'Mahalaya Amavasye', 'State Holiday', 'Karnataka State Gazetted Holiday'],
      ['2026-10-17', 'Puja Holiday', 'Company Holiday', 'Corporate festival break'],
      ['2026-10-20', 'Ayuda Pooja', 'State Gazetted', 'Ayudha Puja workplace holiday'],
      ['2026-10-21', 'Vijayadashami', 'National Gazetted', 'Dussehra / Dasara festival holiday'],
      ['2026-11-01', 'Kannada Rajyotsava', 'State Gazetted', 'Karnataka formation day'],
      ['2026-11-10', 'Deepavali / Naraka Chaturdashi', 'National Gazetted', 'Festival of Lights'],
      ['2026-12-25', 'Christmas Day', 'National Gazetted', 'Christian festival celebration']
    ];
    for (const [date, title, type, description] of holidays) {
      const req = activePool.request();
      req.input('date', date);
      req.input('title', title);
      req.input('type', type);
      req.input('description', description);
      await req.query(`
        IF NOT EXISTS (SELECT 1 FROM dbo.company_holidays WHERE date = @date)
        INSERT INTO dbo.company_holidays (date, title, type, description) VALUES (@date, @title, @type, @description);
      `);
    }
  }
}

/**
 * Automatically migrates any existing records from legacy SQLite hrms.db into MS SQL Server
 * if the destination tables do not already have those records.
 */
async function migrateLegacySQLiteIfPresent(activePool) {
  const sqlitePath = path.resolve(__dirname, 'hrms.db');
  if (!fs.existsSync(sqlitePath)) return;

  let sqlite3;
  try {
    sqlite3 = require('sqlite3');
  } catch (e) {
    return;
  }

  const sqliteDb = new sqlite3.Database(sqlitePath);
  const readAll = (table) =>
    new Promise((resolve) => {
      sqliteDb.all(`SELECT * FROM ${table}`, (err, rows) => {
        if (err || !Array.isArray(rows)) resolve([]);
        else resolve(rows);
      });
    });

  try {
    // 1. Migrate Users
    const users = await readAll('users');
    for (const u of users) {
      const req = activePool.request();
      req.input('username', u.username);
      req.input('password', u.password);
      req.input('name', u.name);
      req.input('role', u.role || 'admin');
      req.input('permissions', u.permissions || '[]');
      await req.query(`
        IF NOT EXISTS (SELECT 1 FROM dbo.users WHERE username = @username)
        INSERT INTO dbo.users (username, password, name, role, permissions)
        VALUES (@username, @password, @name, @role, @permissions);
      `);
    }

    // 2. Migrate Employees
    const employees = await readAll('employees');
    for (const e of employees) {
      const req = activePool.request();
      req.input('emp_code', e.emp_code);
      req.input('name', e.name);
      req.input('department', e.department || '');
      req.input('designation', e.designation || '');
      req.input('date_of_joining', e.date_of_joining || '');
      req.input('base_salary', Number(e.base_salary) || 0);
      req.input('phone', e.phone || '');
      req.input('email', e.email || '');
      req.input('cl_balance', Number(e.cl_balance ?? 12));
      req.input('monthly_cl_quota', Number(e.monthly_cl_quota ?? 1));
      req.input('status', e.status || 'Active');
      req.input('dob', e.dob || '');
      req.input('gender', e.gender || '');
      req.input('blood_group', e.blood_group || '');
      req.input('emergency_contact', e.emergency_contact || '');
      req.input('address', e.address || '');
      req.input('pan_number', e.pan_number || '');
      req.input('aadhaar_number', e.aadhaar_number || '');
      req.input('pf_number', e.pf_number || '');
      req.input('uan_number', e.uan_number || '');
      req.input('esi_number', e.esi_number || '');
      req.input('bank_name', e.bank_name || '');
      req.input('account_number', e.account_number || '');
      req.input('ifsc_code', e.ifsc_code || '');
      req.input('branch_name', e.branch_name || '');
      await req.query(`
        IF NOT EXISTS (SELECT 1 FROM dbo.employees WHERE emp_code = @emp_code)
        INSERT INTO dbo.employees
          (emp_code, name, department, designation, date_of_joining, base_salary, phone, email, cl_balance, monthly_cl_quota, status,
           dob, gender, blood_group, emergency_contact, address, pan_number, aadhaar_number, pf_number, uan_number, esi_number,
           bank_name, account_number, ifsc_code, branch_name)
        VALUES
          (@emp_code, @name, @department, @designation, @date_of_joining, @base_salary, @phone, @email, @cl_balance, @monthly_cl_quota, @status,
           @dob, @gender, @blood_group, @emergency_contact, @address, @pan_number, @aadhaar_number, @pf_number, @uan_number, @esi_number,
           @bank_name, @account_number, @ifsc_code, @branch_name);
      `);
    }

    // 3. Migrate Daily Attendance
    const attendance = await readAll('daily_attendance');
    for (const a of attendance) {
      const req = activePool.request();
      req.input('emp_code', a.emp_code);
      req.input('date', a.date);
      req.input('day_name', a.day_name || '');
      req.input('in_time', a.in_time || null);
      req.input('lunch_out', a.lunch_out || null);
      req.input('lunch_in', a.lunch_in || null);
      req.input('out_time', a.out_time || null);
      req.input('lunch_duration_mins', Number(a.lunch_duration_mins) || 0);
      req.input('normal_duty_hrs', Number(a.normal_duty_hrs ?? 9));
      req.input('actual_work_hrs', Number(a.actual_work_hrs) || 0);
      req.input('ot_hours', Number(a.ot_hours) || 0);
      req.input('less_duty_hours', Number(a.less_duty_hours) || 0);
      req.input('status', a.status || 'Present');
      req.input('remarks', a.remarks || '');
      await req.query(`
        IF NOT EXISTS (SELECT 1 FROM dbo.daily_attendance WHERE emp_code = @emp_code AND date = @date)
        INSERT INTO dbo.daily_attendance
          (emp_code, date, day_name, in_time, lunch_out, lunch_in, out_time, lunch_duration_mins, normal_duty_hrs, actual_work_hrs, ot_hours, less_duty_hours, status, remarks)
        VALUES
          (@emp_code, @date, @day_name, @in_time, @lunch_out, @lunch_in, @out_time, @lunch_duration_mins, @normal_duty_hrs, @actual_work_hrs, @ot_hours, @less_duty_hours, @status, @remarks);
      `);
    }

    // 4. Migrate Employee Loans (only if table is empty in MSSQL to avoid duplicating IDs)
    const mssqlLoanCount = await activePool.request().query('SELECT COUNT(*) AS c FROM dbo.employee_loans');
    if (mssqlLoanCount.recordset[0].c === 0) {
      const loans = await readAll('employee_loans');
      for (const l of loans) {
        const req = activePool.request();
        req.input('emp_code', l.emp_code);
        req.input('loan_type', l.loan_type || 'Loan');
        req.input('total_amount', Number(l.total_amount) || 0);
        req.input('monthly_deduction', Number(l.monthly_deduction) || 0);
        req.input('tenure_months', Number(l.tenure_months) || 1);
        req.input('remaining_balance', Number(l.remaining_balance) || 0);
        req.input('start_month', l.start_month || '2026-10');
        req.input('status', l.status || 'Active');
        await req.query(`
          INSERT INTO dbo.employee_loans (emp_code, loan_type, total_amount, monthly_deduction, tenure_months, remaining_balance, start_month, status)
          VALUES (@emp_code, @loan_type, @total_amount, @monthly_deduction, @tenure_months, @remaining_balance, @start_month, @status);
        `);
      }
    }

    // 5. Migrate Monthly Payroll
    const payrolls = await readAll('monthly_payroll');
    for (const p of payrolls) {
      const req = activePool.request();
      req.input('emp_code', p.emp_code);
      req.input('month_year', p.month_year);
      req.input('base_salary', Number(p.base_salary) || 0);
      req.input('total_days_in_month', Number(p.total_days_in_month) || 31);
      req.input('working_days', Number(p.working_days) || 26);
      req.input('present_days', Number(p.present_days) || 0);
      req.input('holidays', Number(p.holidays) || 0);
      req.input('sundays', Number(p.sundays) || 0);
      req.input('leave_days', Number(p.leave_days) || 0);
      req.input('absent_days', Number(p.absent_days) || 0);
      req.input('total_ot_hours', Number(p.total_ot_hours) || 0);
      req.input('total_less_duty_hours', Number(p.total_less_duty_hours) || 0);
      req.input('ot_amount', Number(p.ot_amount) || 0);
      req.input('less_duty_deduction', Number(p.less_duty_deduction) || 0);
      req.input('pf_deduction', Number(p.pf_deduction) || 0);
      req.input('esi_deduction', Number(p.esi_deduction) || 0);
      req.input('loan_advance_deduction', Number(p.loan_advance_deduction) || 0);
      req.input('other_deductions', Number(p.other_deductions) || 0);
      req.input('net_payable_salary', Number(p.net_payable_salary) || 0);
      req.input('generated_by', p.generated_by || 'Super Admin');
      req.input('payment_status', p.payment_status || 'Generated');
      await req.query(`
        IF NOT EXISTS (SELECT 1 FROM dbo.monthly_payroll WHERE emp_code = @emp_code AND month_year = @month_year)
        INSERT INTO dbo.monthly_payroll
          (emp_code, month_year, base_salary, total_days_in_month, working_days, present_days, holidays, sundays, leave_days, absent_days,
           total_ot_hours, total_less_duty_hours, ot_amount, less_duty_deduction, pf_deduction, esi_deduction, loan_advance_deduction,
           other_deductions, net_payable_salary, generated_by, payment_status)
        VALUES
          (@emp_code, @month_year, @base_salary, @total_days_in_month, @working_days, @present_days, @holidays, @sundays, @leave_days, @absent_days,
           @total_ot_hours, @total_less_duty_hours, @ot_amount, @less_duty_deduction, @pf_deduction, @esi_deduction, @loan_advance_deduction,
           @other_deductions, @net_payable_salary, @generated_by, @payment_status);
      `);
    }

    // 6. Migrate Holidays
    const holidays = await readAll('company_holidays');
    for (const h of holidays) {
      const req = activePool.request();
      req.input('date', h.date);
      req.input('title', h.title);
      req.input('type', h.type || 'Company Holiday');
      req.input('description', h.description || '');
      await req.query(`
        IF NOT EXISTS (SELECT 1 FROM dbo.company_holidays WHERE date = @date)
        INSERT INTO dbo.company_holidays (date, title, type, description) VALUES (@date, @title, @type, @description);
      `);
    }

    // 7. Migrate Biometric Devices
    const devCount = await activePool.request().query('SELECT COUNT(*) AS c FROM dbo.biometric_devices');
    if (devCount.recordset[0].c === 0) {
      const devices = await readAll('biometric_devices');
      for (const d of devices) {
        const req = activePool.request();
        req.input('device_name', d.device_name);
        req.input('device_ip', d.device_ip);
        req.input('port', Number(d.port) || 4370);
        req.input('location', d.location || '');
        req.input('status', d.status || 'Online');
        req.input('auto_sync_interval_mins', Number(d.auto_sync_interval_mins) || 1);
        await req.query(`
          INSERT INTO dbo.biometric_devices (device_name, device_ip, port, location, status, auto_sync_interval_mins, last_sync_time)
          VALUES (@device_name, @device_ip, @port, @location, @status, @auto_sync_interval_mins, GETDATE());
        `);
      }
    }

    // 8. Migrate Biometric Raw Punches
    const punchCount = await activePool.request().query('SELECT COUNT(*) AS c FROM dbo.biometric_raw_punches');
    if (punchCount.recordset[0].c === 0) {
      const punches = await readAll('biometric_raw_punches');
      for (const p of punches) {
        const req = activePool.request();
        req.input('device_id', p.device_id || 'DEVICE_MAIN_01');
        req.input('emp_code', p.emp_code);
        req.input('punch_time', String(p.punch_time || ''));
        req.input('punch_type', p.punch_type || 'AUTO');
        req.input('source', p.source || 'biometric_device_sync');
        await req.query(`
          INSERT INTO dbo.biometric_raw_punches (device_id, emp_code, punch_time, punch_type, source)
          VALUES (@device_id, @emp_code, @punch_time, @punch_type, @source);
        `);
      }
    }

    if (users.length || employees.length || attendance.length || payrolls.length) {
      console.log(`Migrated existing SQLite records into MS SQL Server '${sqlConfig.database}' successfully.`);
    }
  } catch (migErr) {
    console.error('SQLite-to-MSSQL migration warning:', migErr.message);
  } finally {
    sqliteDb.close();
  }
}

async function initDB() {
  try {
    pool = await new sql.ConnectionPool(sqlConfig).connect();
    console.log(`Connected to MS SQL Server database '${sqlConfig.database}' at ${sqlConfig.server}:${sqlConfig.port}`);
    await createTables(pool);
    await seedDefaultHolidays(pool);
    await migrateLegacySQLiteIfPresent(pool);
    return pool;
  } catch (err) {
    console.error(`Failed to connect to MS SQL Server (${sqlConfig.server}/${sqlConfig.database}):`, err.message);
    throw err;
  }
}

const ready = initDB();

async function queryAsync(sqlText, params = []) {
  const activePool = await ready;
  const converted = convertPlaceholders(sqlText);
  const request = activePool.request();
  bindParams(request, params);
  return request.query(converted);
}

const db = {
  sql,
  ready,
  query: queryAsync,

  get(sqlText, params, cb) {
    if (typeof params === 'function') {
      cb = params;
      params = [];
    }
    queryAsync(sqlText, params || [])
      .then((res) => cb && cb(null, res.recordset ? res.recordset[0] : undefined))
      .catch((err) => cb && cb(normalizeSqlError(err)));
  },

  all(sqlText, params, cb) {
    if (typeof params === 'function') {
      cb = params;
      params = [];
    }
    queryAsync(sqlText, params || [])
      .then((res) => cb && cb(null, res.recordset || []))
      .catch((err) => cb && cb(normalizeSqlError(err)));
  },

  run(sqlText, params, cb) {
    if (typeof params === 'function') {
      cb = params;
      params = [];
    }
    const trimmed = sqlText.trim();
    const isPlainInsert = /^INSERT\s+/i.test(trimmed);
    const effectiveSql = isPlainInsert
      ? `${trimmed.replace(/;+$/, '')}; SELECT CAST(SCOPE_IDENTITY() AS INT) AS lastID;`
      : trimmed;

    queryAsync(effectiveSql, params || [])
      .then((res) => {
        const ctx = {
          lastID: res.recordset && res.recordset[0] ? res.recordset[0].lastID : null,
          changes: Array.isArray(res.rowsAffected) ? (res.rowsAffected[0] || 0) : 0
        };
        if (cb) cb.call(ctx, null);
      })
      .catch((err) => {
        if (cb) cb.call({ lastID: null, changes: 0 }, normalizeSqlError(err));
      });
  },

  serialize(fn) {
    ready.then(() => fn()).catch((err) => console.error('DB serialize error:', err.message));
  }
};

module.exports = db;
