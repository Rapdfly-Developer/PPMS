const BODY = `# RF Health

> RF Health (PPMS) is a patient practice management system for doctors who work across multiple hospitals in India. One doctor, one account, one patient record across every hospital. Built by RAPDFLY PRIVATE LIMITED, Bangalore, Karnataka, India.

## What it does
- Appointments and scheduling per hospital, with a single sign-in and hospital switcher
- Electronic medical records, prescriptions and surgery notes
- Billing, analytics, scanned paper-record import with searchable text
- Role-based access (doctor, front desk, billing, admin) with an audit log

## Pricing (INR)
- Monthly: 1,299 per month (first month 75% off)
- 5 Doctors: 2,999 per month, up to 5 doctor logins (first month 75% off)
- Yearly: 9,999 per year
- 7-day free trial, no card required

## Pages
- [Home](https://ppmsai.com/): product overview, pricing and FAQ
- [Why PPMS](https://ppmsai.com/why-ppms/): why an ophthalmology-specific system
- [Privacy Policy](https://ppmsai.com/privacy)
- [Terms](https://ppmsai.com/terms)
- [Refund Policy](https://ppmsai.com/refund)
`;

export function GET() {
  return new Response(BODY, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
