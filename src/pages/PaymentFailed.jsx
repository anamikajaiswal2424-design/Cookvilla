import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { readPayment } from "../services/paymentService";
import "./PaymentConfirmation.css";

const PaymentFailed = () => {
  const [loading, setLoading] = useState(true);
  const [fallbackDate] = useState(() => new Date().toLocaleString("en-IN"));
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const payment = readPayment();
  const transactionId = params.get("transactionId") || payment?.txnid || "";
  const amount = params.get("amount") ?? payment?.amount ?? "";
  const status = params.get("status") || "Failed";
  const date = params.get("date") || fallbackDate;

  useEffect(() => {
    const timer = setTimeout(() => setLoading(false), 5000);
    return () => clearTimeout(timer);
  }, []);

  if (loading) {
    return (
      <main className="payment-confirmation loading-spinner" role="status" aria-label="Loading payment result">
        <svg xmlns="http://www.w3.org/2000/svg" width="50" height="50" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid" className="lds-spinner" aria-hidden="true">
          <circle cx="50" cy="50" fill="none" stroke="#333" strokeWidth="10" r="35" strokeDasharray="164.93361431346415 56.97787143782138">
            <animateTransform attributeName="transform" type="rotate" repeatCount="indefinite" dur="1s" values="0 50 50;360 50 50" keyTimes="0;1" />
          </circle>
        </svg>
      </main>
    );
  }

  return (
    <main className="payment-confirmation confirmation-container">
      <section className="confirmation-box">
        <svg className="ft-red-cross" xmlns="http://www.w3.org/2000/svg" height="100" width="100" viewBox="0 0 48 48" aria-hidden="true">
          <circle className="circle" fill="#ff0000" cx="24" cy="24" r="22" />
          <path className="cross" fill="none" stroke="#fff" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" strokeMiterlimit="10" d="M16 16L32 32M32 16L16 32" />
        </svg>
        <p className="confirmation-message py-3">
          We regret to inform you that your payment has failed. Please try again.
        </p>
        <div className="transaction-details">
          <p><strong>Transaction ID:</strong> {transactionId}</p>
          <p><strong>Amount:</strong> ₹{amount}</p>
          <p><strong>Paid Status:</strong> {status}</p>
          <p><strong>Date:</strong> {date}</p>
        </div>
        <Link to="/payment" className="confirmation-button failed">Try again</Link>
      </section>
    </main>
  );
};

export default PaymentFailed;
