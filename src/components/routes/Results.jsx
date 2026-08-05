import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { getLastResult } from '../../services/analysisClient';

const RISK_STYLES = {
  high: { badge: 'bg-red-100 text-red-700 border-red-300', border: 'border-red-500', bg: 'bg-red-50' },
  medium: { badge: 'bg-yellow-100 text-yellow-700 border-yellow-300', border: 'border-yellow-500', bg: 'bg-yellow-50' },
  low: { badge: 'bg-green-100 text-green-700 border-green-300', border: 'border-green-400', bg: 'bg-green-50' },
};

const CATEGORY_LABELS = {
  privacy: 'Privacy',
  'data-sharing': 'Data sharing',
  'content-rights': 'Your content',
  liability: 'Liability',
  'dispute-resolution': 'Disputes',
  termination: 'Termination',
  billing: 'Billing',
  'changes-to-terms': 'Changes to terms',
  other: 'Other',
};

const RiskBadge = ({ risk }) => (
  <span
    className={`inline-block text-xs font-bold uppercase px-2 py-0.5 rounded-full border ${
      (RISK_STYLES[risk] || RISK_STYLES.medium).badge
    }`}
  >
    {risk} risk
  </span>
);

const Results = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [report, setReport] = useState(location.state?.report || null);
  const [loading, setLoading] = useState(!location.state?.report);

  useEffect(() => {
    // Popup was closed and reopened mid/post analysis — recover the last
    // completed report from session storage.
    if (!report) {
      getLastResult()
        .then((last) => setReport(last))
        .finally(() => setLoading(false));
    }
  }, [report]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-gray-100 p-6">
        <p className="text-gray-600">Loading analysis results…</p>
      </div>
    );
  }

  if (!report) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-gray-100 p-6">
        <div className="bg-white shadow-xl rounded-lg p-6 max-w-md w-full text-center">
          <h1 className="text-2xl font-bold text-red-600 mb-4">No results yet</h1>
          <p className="text-gray-600 mb-6">Run an analysis to see a report here.</p>
          <button
            onClick={() => navigate('/analyzer')}
            className="bg-blue-600 hover:bg-blue-700 text-white font-bold py-2 px-6 rounded-lg"
          >
            Go to Analyzer
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center min-h-screen bg-gray-100 p-4">
      <div className="bg-white shadow-xl rounded-lg p-5 max-w-md w-full">
        <div className="flex items-center justify-between mb-1">
          <h1 className="text-xl font-bold text-blue-600">Analysis Report</h1>
          <RiskBadge risk={report.overallRisk} />
        </div>
        {report.meta?.title && (
          <p className="text-xs text-gray-400 truncate mb-3">{report.meta.title}</p>
        )}

        <div className="mb-4">
          <h2 className="text-sm font-semibold text-gray-800 mb-1">What you're agreeing to</h2>
          <p className="text-gray-700 text-sm bg-gray-50 p-3 rounded-lg">{report.summary}</p>
        </div>

        {report.findings?.length > 0 && (
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-gray-800 mb-2">
              Concerns found ({report.findings.length})
            </h2>
            <ul className="space-y-2">
              {report.findings.map((finding) => {
                const style = RISK_STYLES[finding.risk] || RISK_STYLES.medium;
                return (
                  <li
                    key={finding.id}
                    className={`border-l-4 ${style.border} ${style.bg} pl-3 pr-2 py-2 rounded-r-lg`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-sm text-gray-900">{finding.title}</span>
                      <span className="text-[10px] uppercase font-semibold text-gray-500 whitespace-nowrap">
                        {CATEGORY_LABELS[finding.category] || finding.category}
                      </span>
                    </div>
                    <p className="text-sm text-gray-700 mt-1">{finding.explanation}</p>
                    {finding.quote && (
                      <blockquote className="text-xs text-gray-500 italic border-l-2 border-gray-300 pl-2 mt-1">
                        “{finding.quote}”
                      </blockquote>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {report.findings?.length === 0 && (
          <p className="text-sm text-green-700 bg-green-50 p-3 rounded-lg mb-4">
            No significant concerns were found in this document.
          </p>
        )}

        {report.recommendations?.length > 0 && (
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-gray-800 mb-2">What you can do</h2>
            <ul className="list-disc list-inside space-y-1 text-sm text-gray-700">
              {report.recommendations.map((rec, i) => (
                <li key={i}>{rec}</li>
              ))}
            </ul>
          </div>
        )}

        {report.meta?.documents?.length > 1 && (
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-gray-800 mb-1">Documents analyzed</h2>
            <ul className="text-xs text-gray-600 space-y-0.5">
              {report.meta.documents.map((doc, i) => (
                <li key={i} className="truncate">
                  {i === 0 ? '• This page' : `• ${doc.title}`}
                  {i > 0 && <span className="text-gray-400"> (linked)</span>}
                </li>
              ))}
            </ul>
          </div>
        )}

        <p className="text-[10px] text-gray-400 mb-3">
          AI-generated informational summary — not legal advice.
          {report.meta?.sectionCount ? ` Analyzed ${report.meta.sectionCount} sections.` : ''}
        </p>

        <div className="flex justify-between text-sm">
          <button onClick={() => navigate('/analyzer')} className="text-blue-600 hover:text-blue-800">
            ← Analyze another
          </button>
          <button
            onClick={() => navigate('/')}
            className="bg-blue-600 hover:bg-blue-700 text-white font-bold py-2 px-5 rounded-lg"
          >
            Home
          </button>
        </div>
      </div>
    </div>
  );
};

export default Results;
