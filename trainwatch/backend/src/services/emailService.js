const nodemailer = require('nodemailer');
const logger = require('../utils/logger');

const transport = nodemailer.createTransport({
  host: process.env.SMTP_HOST || 'smtp.gmail.com',
  port: parseInt(process.env.SMTP_PORT) || 587,
  secure: false,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

async function sendAlertEmail({ to, userName, alert, snapshot }) {
  const subject = `🚆 TrainWatch Alert: ${snapshot.seats_available ?? 'WL'} seats — ${alert.train_name || alert.train_number}`;

  const statusColor = snapshot.seats_available > 10 ? '#1E7145' :
                      snapshot.seats_available > 0  ? '#8A5000' : '#7B2020';

  const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#F0F2F5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">
  <div style="max-width:560px;margin:32px auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 12px rgba(0,0,0,.08)">
    <div style="background:#1B2A4A;padding:28px 32px">
      <div style="font-size:22px;font-weight:700;color:#fff;letter-spacing:-0.5px">🚆 TrainWatch</div>
      <div style="font-size:13px;color:#A0B4D0;margin-top:4px">Smart ticket availability alerts</div>
    </div>
    <div style="padding:28px 32px">
      <p style="margin:0 0 20px;font-size:15px;color:#444">Hi ${userName},</p>
      <p style="margin:0 0 24px;font-size:15px;color:#444">Your monitored train has an availability update:</p>

      <div style="background:#F8F9FC;border-radius:10px;padding:20px 24px;margin-bottom:24px">
        <div style="font-size:18px;font-weight:600;color:#1B2A4A;margin-bottom:16px">
          ${alert.train_name || `Train ${alert.train_number}`}
          <span style="font-size:13px;font-weight:400;color:#888;margin-left:6px">#${alert.train_number}</span>
        </div>
        <table style="width:100%;border-collapse:collapse">
          <tr>
            <td style="padding:6px 0;font-size:13px;color:#666;width:120px">Route</td>
            <td style="padding:6px 0;font-size:14px;font-weight:500;color:#222">${alert.from_station} → ${alert.to_station}</td>
          </tr>
          <tr>
            <td style="padding:6px 0;font-size:13px;color:#666">Date</td>
            <td style="padding:6px 0;font-size:14px;font-weight:500;color:#222">${alert.travel_date}</td>
          </tr>
          <tr>
            <td style="padding:6px 0;font-size:13px;color:#666">Class</td>
            <td style="padding:6px 0;font-size:14px;font-weight:500;color:#222">${alert.class_code}</td>
          </tr>
        </table>
      </div>

      <div style="background:${statusColor}18;border:1.5px solid ${statusColor}40;border-radius:10px;padding:18px 24px;text-align:center;margin-bottom:24px">
        <div style="font-size:13px;color:${statusColor};font-weight:500;margin-bottom:6px">AVAILABILITY NOW</div>
        <div style="font-size:36px;font-weight:700;color:${statusColor}">${snapshot.status_text}</div>
        ${snapshot.waitlist > 0 ? `<div style="font-size:13px;color:#888;margin-top:4px">Waitlist: ${snapshot.waitlist}</div>` : ''}
        ${snapshot.price ? `<div style="font-size:15px;color:#444;margin-top:8px">Fare: ₹${snapshot.price}</div>` : ''}
      </div>

      <p style="margin:0 0 20px;font-size:13px;color:#888;text-align:center">
        Checked at ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
        ${snapshot.is_demo ? ' · (Demo data — configure SMTP for live data)' : ''}
      </p>

      <div style="text-align:center">
        <a href="${process.env.FRONTEND_URL || 'http://localhost:5173'}/alerts" 
           style="display:inline-block;background:#1B2A4A;color:#fff;padding:12px 28px;border-radius:8px;text-decoration:none;font-size:14px;font-weight:500">
          View Alert →
        </a>
      </div>
    </div>
    <div style="padding:16px 32px;border-top:1px solid #F0F0F0;text-align:center">
      <p style="margin:0;font-size:12px;color:#aaa">
        You're receiving this because you set up an alert on TrainWatch.<br>
        Manage your alerts at <a href="${process.env.FRONTEND_URL || 'http://localhost:5173'}" style="color:#2E5FA3">trainwatch.app</a>
      </p>
    </div>
  </div>
</body>
</html>`;

  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
    logger.warn(`[Email] SMTP not configured — would send to ${to}: ${subject}`);
    return { simulated: true };
  }

  await transport.sendMail({
    from: process.env.EMAIL_FROM || 'TrainWatch <noreply@trainwatch.app>',
    to,
    subject,
    html,
  });

  logger.info(`[Email] Sent to ${to}: ${subject}`);
  return { sent: true };
}

module.exports = { sendAlertEmail };
