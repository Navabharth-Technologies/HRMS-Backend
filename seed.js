const db = require('./database');
const bcrypt = require('bcryptjs');

async function seed() {
  try {
    await db.ready;

    // 1. Super Admin
    const superRes = await db.query("SELECT TOP 1 * FROM dbo.users WHERE username = ?", ['superadmin']);
    if (superRes.recordset.length === 0) {
      const hashedPassword = await bcrypt.hash('superadmin123', 10);
      await db.query(
        `INSERT INTO dbo.users (username, password, name, role, permissions) VALUES (?, ?, ?, ?, ?)`,
        [
          'superadmin',
          hashedPassword,
          'Super Administrator',
          'super_admin',
          JSON.stringify([
            'attendance_tracking',
            'leave_cl_balance',
            'payroll_management',
            'reports_and_slips',
            'admin_management'
          ])
        ]
      );
    }

    // 2. Biometric Device
    const devRes = await db.query("SELECT TOP 1 * FROM dbo.biometric_devices WHERE device_name = ?", ['eSSL BioFace K30 Main Gate']);
    if (devRes.recordset.length === 0) {
      await db.query(`
        INSERT INTO dbo.biometric_devices (device_name, device_ip, port, location, status, auto_sync_interval_mins, last_sync_time)
        VALUES ('eSSL BioFace K30 Main Gate', '192.168.1.201', 4370, 'Main Entrance & Lobby', 'Online', 1, GETDATE())
      `);
    }

    // 3. Employees (Seed only if employees table is empty)
    const empCountRes = await db.query('SELECT COUNT(*) AS count FROM dbo.employees');
    if (empCountRes.recordset[0].count === 0) {
      const employeesList = [
        {
          code: 'EMP101', name: 'Prabhavati', dept: 'Operations & Assembly', desig: 'Senior Specialist', doj: '2023-01-15',
          salary: 25000, phone: '+91 98765 43210', cl: 7, dob: '1992-05-14', gender: 'Female', blood_group: 'B+',
          emergency: '+91 98765 43219 (Husband: Rajesh)', address: '#45, 2nd Main, Rajajinagar, Bangalore - 560010',
          pan: 'ABCDE1234F', aadhaar: 'XXXX-XXXX-4589', pf: 'KN/BNG/0045231/000/101', uan: '100984562310',
          esi: '5100098765432001', bank: 'State Bank of India', acc: '30987654321', ifsc: 'SBIN0004561', branch: 'Rajajinagar Industrial Estate'
        },
        {
          code: 'EMP102', name: 'Ramesh Kumar', dept: 'Production & CNC', desig: 'Senior Machine Operator', doj: '2022-06-10',
          salary: 22000, phone: '+91 98765 43211', cl: 10, dob: '1989-11-22', gender: 'Male', blood_group: 'O+',
          emergency: '+91 98765 43220 (Brother: Suresh)', address: '#12, Peenya 3rd Phase, Bangalore - 560058',
          pan: 'BCDEF2345G', aadhaar: 'XXXX-XXXX-7812', pf: 'KN/BNG/0045231/000/102', uan: '100984562311',
          esi: '5100098765432002', bank: 'Canara Bank', acc: '0456101098765', ifsc: 'CNRB0001234', branch: 'Peenya Industrial Area'
        },
        {
          code: 'EMP103', name: 'Anita Desai', dept: 'Quality Control', desig: 'Quality Assurance Lead', doj: '2024-03-01',
          salary: 28000, phone: '+91 98765 43212', cl: 12, dob: '1995-08-30', gender: 'Female', blood_group: 'A+',
          emergency: '+91 98765 43221 (Father: Ramesh)', address: '#88, 5th Cross, Malleshwaram, Bangalore - 560003',
          pan: 'CDEFG3456H', aadhaar: 'XXXX-XXXX-9021', pf: 'KN/BNG/0045231/000/103', uan: '100984562312',
          esi: '5100098765432003', bank: 'HDFC Bank', acc: '50100234567891', ifsc: 'HDFC0000456', branch: 'Malleshwaram 8th Cross'
        },
        {
          code: 'EMP104', name: 'Vikram Singh', dept: 'Maintenance & Electrical', desig: 'Senior Technician', doj: '2021-11-20',
          salary: 24000, phone: '+91 98765 43213', cl: 8, dob: '1991-03-18', gender: 'Male', blood_group: 'AB+',
          emergency: '+91 98765 43222 (Wife: Sunita)', address: '#24, Yeshwanthpur Industrial Suburb, Bangalore - 560022',
          pan: 'DEFGH4567J', aadhaar: 'XXXX-XXXX-3345', pf: 'KN/BNG/0045231/000/104', uan: '100984562313',
          esi: '5100098765432004', bank: 'Axis Bank', acc: '918020045678912', ifsc: 'UTIB0000123', branch: 'Yeshwanthpur Branch'
        },
        {
          code: 'EMP105', name: 'Pooja Hegde', dept: 'Packaging & Dispatch', desig: 'Logistics Executive', doj: '2023-08-05',
          salary: 21000, phone: '+91 98765 43214', cl: 11, dob: '1996-12-05', gender: 'Female', blood_group: 'O-',
          emergency: '+91 98765 43223 (Mother: Savitri)', address: '#19, BTM Layout 2nd Stage, Bangalore - 560076',
          pan: 'EFGHI5678K', aadhaar: 'XXXX-XXXX-6678', pf: 'KN/BNG/0045231/000/105', uan: '100984562314',
          esi: '5100098765432005', bank: 'ICICI Bank', acc: '002301546789', ifsc: 'ICIC0000023', branch: 'BTM Layout Branch'
        },
        {
          code: 'EMP106', name: 'Suresh Gowda', dept: 'Inventory & Stores', desig: 'Store Officer', doj: '2020-02-14',
          salary: 26000, phone: '+91 98765 43215', cl: 9, dob: '1988-07-25', gender: 'Male', blood_group: 'B+',
          emergency: '+91 98765 43224 (Brother: Manjunath)', address: '#73, Vijaynagar West, Bangalore - 560040',
          pan: 'FGHIJ6789L', aadhaar: 'XXXX-XXXX-9912', pf: 'KN/BNG/0045231/000/106', uan: '100984562315',
          esi: '5100098765432006', bank: 'Punjab National Bank', acc: '1234000100234567', ifsc: 'PUNB0123400', branch: 'Vijaynagar Bangalore'
        }
      ];

      for (const emp of employeesList) {
        await db.query(
          `IF NOT EXISTS (SELECT 1 FROM dbo.employees WHERE emp_code = ?)
           INSERT INTO dbo.employees
           (emp_code, name, department, designation, date_of_joining, base_salary, phone, email, cl_balance, monthly_cl_quota, status,
            dob, gender, blood_group, emergency_contact, address, pan_number, aadhaar_number, pf_number, uan_number, esi_number,
            bank_name, account_number, ifsc_code, branch_name)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'Active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            emp.code,
            emp.code, emp.name, emp.dept, emp.desig, emp.doj, emp.salary, emp.phone, `${emp.code.toLowerCase()}@hrms.corp`, emp.cl,
            emp.dob, emp.gender, emp.blood_group, emp.emergency, emp.address, emp.pan, emp.aadhaar, emp.pf, emp.uan, emp.esi,
            emp.bank, emp.acc, emp.ifsc, emp.branch
          ]
        );
      }
    }

    // 4. Active Loans (seed only if table is empty)
    const loanCountRes = await db.query('SELECT COUNT(*) AS count FROM dbo.employee_loans');
    if (loanCountRes.recordset[0].count === 0) {
      await db.query(`
        INSERT INTO dbo.employee_loans (emp_code, loan_type, total_amount, monthly_deduction, tenure_months, remaining_balance, start_month, status)
        VALUES
          ('EMP101', 'Salary Advance', 6000, 1500, 4, 4500, '2026-10', 'Active'),
          ('EMP102', 'Festival Loan', 10000, 2000, 5, 8000, '2026-10', 'Active'),
          ('EMP104', 'Medical Loan', 15000, 2500, 6, 12500, '2026-10', 'Active')
      `);
    }

    // 5. Attendance (seed October baseline only if table is empty)
    const attCountRes = await db.query('SELECT COUNT(*) AS count FROM dbo.daily_attendance');
    if (attCountRes.recordset[0].count === 0) {
      await seedAllEmployeesAttendance();
    }
  } catch (err) {
    console.error('Seed error:', err.message);
  }
}

async function seedAllEmployeesAttendance() {
  const daysInOctober = 31;
  const holidays = {
    '2026-10-02': 'Gandhi Jayanthi',
    '2026-10-10': 'Mahalaya Amavasye',
    '2026-10-17': 'Puja Holiday',
    '2026-10-20': 'Ayuda Pooja',
    '2026-10-21': 'Vijayadashami'
  };

  const dayNames = ['Thursday', 'Friday', 'Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday'];
  const empCodes = ['EMP101', 'EMP102', 'EMP103', 'EMP104', 'EMP105', 'EMP106'];

  for (let empIdx = 0; empIdx < empCodes.length; empIdx++) {
    const empCode = empCodes[empIdx];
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
      } else if (day === 22 && empCode === 'EMP101') {
        status = 'Leave';
        remarks = 'Casual Leave Approved';
      } else if (day === 15 && empCode === 'EMP102') {
        status = 'Leave';
        remarks = 'Casual Leave Approved';
      } else if (day === 8 && empCode === 'EMP104') {
        status = 'Leave';
        remarks = 'Sick Leave';
      } else {
        const inMins = ((empIdx * 7 + day * 3) % 25) - 10;
        const outMins = (empIdx * 11 + day * 5) % 45;

        const inHour = inMins < 0 ? '08' : '09';
        const inMinFormatted = inMins >= 0 ? `${inMins < 10 ? '0' + inMins : inMins}` : `${60 + inMins}`;
        inTime = `${inHour}:${inMinFormatted}:00 AM`;

        lunchOut = '02:00:00 PM';
        const lunchReturnMin = 30 + ((day + empIdx) % 8);
        lunchIn = `02:${lunchReturnMin}:00 PM`;
        lunchDur = lunchReturnMin;

        outTime = `07:${outMins < 10 ? '0' + outMins : outMins}:00 PM`;

        if (outMins > 0) ot = +(outMins / 60).toFixed(2);
        if (inMins > 0) {
          less = +(inMins / 60).toFixed(2);
          remarks = `Late in ${inMins}m`;
        } else if (ot > 0) {
          remarks = `OT ${outMins}m`;
        }
      }

      const actual = status === 'Present' ? norm + ot - less : 0;

      await db.query(
        `IF NOT EXISTS (SELECT 1 FROM dbo.daily_attendance WHERE emp_code = ? AND date = ?)
         INSERT INTO dbo.daily_attendance
         (emp_code, date, day_name, in_time, lunch_out, lunch_in, out_time, lunch_duration_mins, normal_duty_hrs, actual_work_hrs, ot_hours, less_duty_hours, status, remarks)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [empCode, date, empCode, date, dayName, inTime, lunchOut, lunchIn, outTime, lunchDur, norm, actual, ot, less, status, remarks]
      );
    }
  }
  console.log('Seeded complete 31 days October attendance in MS SQL Server successfully!');
}

module.exports = seed;
