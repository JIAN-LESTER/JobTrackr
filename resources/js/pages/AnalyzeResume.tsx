import { Head, Link, useForm } from '@inertiajs/react';
import {
    ArrowRight,
    BriefcaseBusiness,
    Check,
    CheckCircle2,
    ChevronDown,
    CircleAlert,
    FileSearch,
    FileText,
    SearchCheck,
    Sparkles,
    Target,
    Upload,
    WandSparkles,
} from 'lucide-react';
import type { DragEvent, FormEvent } from 'react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import InputError from '@/components/input-error';
import { Button } from '@/components/ui/button';
import {
    Collapsible,
    CollapsibleContent,
    CollapsibleTrigger,
} from '@/components/ui/collapsible';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import type { Application } from '@/types/Application';
import type {
    ResumeAnalysis,
    ResumeAnalysisResult,
} from '@/types/ResumeAnalysis';

type Props = {
    applications: Application[];
    resumeDocuments: ResumeDocument[];
    analyses: PaginatedAnalyses;
    selectedApplicationId: number | null;
    dailyLimit: number;
    analysesToday: number;
    nextResetAt: string;
    cooldownMinutes: number;
    cooldownSecondsRemaining: number;
};

type PaginatedAnalyses = {
    data: ResumeAnalysis[];
    links: Array<{ url: string | null; label: string; active: boolean }>;
    current_page: number;
    from: number | null;
    to: number | null;
    total: number;
};

type ResumeSource = 'document' | 'upload';
type JobSource = 'application' | 'custom';

type ResumeDocument = {
    document_id: number;
    file_name: string;
    file_size: number | null;
    file_url: string | null;
    mime_type: string | null;
    created_at: string;
};

type Form = {
    job_source: JobSource;
    job_application_id: string;
    custom_job_title: string;
    custom_company_name: string;
    job_description: string;
    job_post_url: string;
    resume_source: ResumeSource;
    resume_document_id: string;
    resume_file: File | null;
};

type FormErrors = Partial<Record<keyof Form | 'analysis', string>>;

type TimerState = {
    currentTime: number | null;
    cooldownEndsAt: number;
    cooldownSecondsRemaining: number;
};

type AnalysisSectionKey = keyof Omit<
    ResumeAnalysisResult,
    'match_score' | 'company_name'
>;

const resultGroups: Array<{
    title: string;
    description: string;
    sections: Array<{
        key: AnalysisSectionKey;
        title: string;
        tone: 'positive' | 'attention' | 'action';
    }>;
}> = [
    {
        title: 'Match overview',
        description: 'See what already fits and where the clearest gaps are.',
        sections: [
            {
                key: 'relevant_skills_present',
                title: 'Relevant skills found',
                tone: 'positive',
            },
            {
                key: 'missing_technical_skills',
                title: 'Technical gaps',
                tone: 'attention',
            },
        ],
    },
    {
        title: 'Tailoring priorities',
        description: 'Use these changes before sending the application.',
        sections: [
            {
                key: 'keyword_recommendations',
                title: 'Keywords to add naturally',
                tone: 'action',
            },
            {
                key: 'weak_or_unclear_sections',
                title: 'Sections to clarify',
                tone: 'attention',
            },
        ],
    },
    {
        title: 'Resume improvements',
        description: 'Strengthen the evidence and wording in your resume.',
        sections: [
            {
                key: 'experience_and_project_alignment',
                title: 'Experience and project alignment',
                tone: 'positive',
            },
            {
                key: 'suggested_bullet_point_improvements',
                title: 'Suggested bullet improvements',
                tone: 'action',
            },
        ],
    },
];

const formatDate = (value: string) =>
    new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(
        new Date(value),
    );

const formatTime = (value: string) =>
    new Intl.DateTimeFormat(undefined, {
        hour: 'numeric',
        minute: '2-digit',
    }).format(new Date(value));

const formatStatus = (value: string) =>
    value
        .split('_')
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' ');

const formatSalary = (minimum: string | null, maximum: string | null) => {
    if (minimum && maximum) {
        return `${minimum} - ${maximum}`;
    }

    return minimum || maximum || 'Not specified';
};

const formatFileSize = (bytes: number | null) => {
    if (!bytes) {
        return 'Size unavailable';
    }

    if (bytes < 1024 * 1024) {
        return `${Math.round(bytes / 1024)} KB`;
    }

    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const formatCooldown = (seconds: number) => {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const remainingSeconds = seconds % 60;

    if (hours > 0) {
        return `${hours}:${String(minutes).padStart(2, '0')}:${String(remainingSeconds).padStart(2, '0')}`;
    }

    return `${minutes}:${String(remainingSeconds).padStart(2, '0')}`;
};

const secondsBetween = (endTime: number, currentTime: number) =>
    Math.max(0, Math.ceil((endTime - currentTime) / 1000));

const cleanPageLabel = (label: string) =>
    label
        .replace('&laquo; Previous', 'Previous')
        .replace('Next &raquo;', 'Next');

const genericCompanyNames = ['Imported', 'Unknown company', 'Website'];
const genericApplicationTitles = ['Application', 'Imported job'];

const cleanLabel = (value: string | null | undefined) => value?.trim() || '';

const websiteLabel = (url: string | null) => {
    if (!url) {
        return '';
    }

    try {
        return new URL(url).hostname.replace(/^www\./, '') || '';
    } catch {
        return '';
    }
};

const isGenericCompanyName = (value: string) =>
    genericCompanyNames.some(
        (name) => name.toLowerCase() === value.toLowerCase(),
    );

const isGenericApplicationTitle = (value: string) =>
    genericApplicationTitles.some(
        (title) => title.toLowerCase() === value.toLowerCase(),
    );

const companyFromDescription = (description: string) => {
    const patterns = [
        /(?:^|\n)\s*(?:company|employer|organization|hiring company)\s*[:-]\s*([^\n\r|\u2022]+)/i,
        /(?:^|\n)\s*about\s+(?!us\b|the company\b|our company\b)([A-Z][^\n\r.]{1,79})/,
        /(?:^|\n)\s*at\s+([A-Z][-A-Za-z0-9&.' ]{1,60}),\s+(?:we|our)\b/i,
    ];

    for (const pattern of patterns) {
        const match = description.match(pattern);
        const company = match?.[1]?.trim().replace(/[.,;:]$/, '');

        if (company && company.length <= 80) {
            return company;
        }
    }

    return '';
};

const analysisCompanyName = (item: ResumeAnalysis) => {
    const savedCompany = cleanLabel(item.job_application?.company?.name);
    const analyzedCompany = cleanLabel(item.analysis.company_name);
    const descriptionCompany = companyFromDescription(item.job_description);
    const urlCompany = websiteLabel(item.job_post_url);

    return (
        [savedCompany, analyzedCompany, descriptionCompany, urlCompany].find(
            (company) => company && !isGenericCompanyName(company),
        ) ||
        savedCompany ||
        analyzedCompany ||
        descriptionCompany ||
        urlCompany ||
        'Unknown company'
    );
};

const analysisTitle = (item: ResumeAnalysis) => {
    const title = cleanLabel(item.job_application?.job_title);

    return title && !isGenericApplicationTitle(title)
        ? title
        : analysisCompanyName(item);
};

const firstError = (errors: FormErrors) =>
    errors.analysis ||
    errors.job_source ||
    errors.job_description ||
    errors.custom_job_title ||
    errors.custom_company_name ||
    errors.job_post_url ||
    errors.resume_source ||
    errors.resume_document_id ||
    errors.resume_file ||
    errors.job_application_id ||
    'Resume analysis could not be completed.';

export default function AnalyzeResume({
    applications,
    resumeDocuments,
    analyses,
    selectedApplicationId,
    dailyLimit,
    analysesToday,
    nextResetAt,
    cooldownMinutes,
    cooldownSecondsRemaining,
}: Props) {
    const initialApplication =
        applications.find(
            (item) => item.application_id === selectedApplicationId,
        ) || applications[0];
    const [submitError, setSubmitError] = useState<string | null>(null);
    const initialResumeSource: ResumeSource = resumeDocuments.length
        ? 'document'
        : 'upload';
    const form = useForm<Form>({
        job_source: 'application',
        job_application_id: initialApplication
            ? String(initialApplication.application_id)
            : '',
        custom_job_title: initialApplication?.job_title || '',
        custom_company_name: initialApplication?.company?.name || '',
        job_description: '',
        job_post_url: '',
        resume_source: initialResumeSource,
        resume_document_id: resumeDocuments[0]
            ? String(resumeDocuments[0].document_id)
            : '',
        resume_file: null,
    });
    const errors = form.errors as FormErrors;
    const remaining = Math.max(0, dailyLimit - analysesToday);
    const currentAnalysisId = analyses.data[0]?.resume_analysis_id;
    const [openAnalysisId, setOpenAnalysisId] = useState<number | null>(
        currentAnalysisId ?? null,
    );
    const [isApplicationDetailsOpen, setIsApplicationDetailsOpen] =
        useState(false);
    const [isApplicationModalOpen, setIsApplicationModalOpen] = useState(false);
    const [isResumePreviewOpen, setIsResumePreviewOpen] = useState(false);
    const [timerState, setTimerState] = useState<TimerState>({
        currentTime: null,
        cooldownEndsAt: cooldownSecondsRemaining * 1000,
        cooldownSecondsRemaining,
    });

    const cooldownRemaining =
        timerState.currentTime === null
            ? cooldownSecondsRemaining
            : secondsBetween(timerState.cooldownEndsAt, timerState.currentTime);
    const resetRemaining =
        timerState.currentTime === null
            ? 0
            : secondsBetween(
                  new Date(nextResetAt).getTime(),
                  timerState.currentTime,
              );
    const isQuotaReached = remaining === 0;
    const isCooldownActive = cooldownRemaining > 0;
    const selectedResumeDocument = resumeDocuments.find(
        (resume) => String(resume.document_id) === form.data.resume_document_id,
    );
    const selectedApplication = applications.find(
        (application) =>
            String(application.application_id) === form.data.job_application_id,
    );
    const selectedApplicationDescription =
        selectedApplication?.job_description?.trim() || '';
    const hasJobDetails =
        form.data.job_source === 'application'
            ? Boolean(selectedApplication && selectedApplicationDescription)
            : Boolean(
                  form.data.custom_job_title.trim() &&
                      form.data.job_description.trim(),
              );
    const hasResume =
        form.data.resume_source === 'document'
            ? Boolean(selectedResumeDocument)
            : Boolean(form.data.resume_file);
    const submitLabel = form.processing
        ? 'Analyzing resume...'
        : isQuotaReached
          ? 'Daily analysis limit reached'
          : isCooldownActive
            ? `Wait ${formatCooldown(cooldownRemaining)}`
            : !hasJobDetails
              ? form.data.job_source === 'application' && !selectedApplication
                  ? 'Add a job application first'
                  : 'Complete the job details first'
              : !hasResume
                ? 'Upload a resume first'
                : 'Analyze and save';
    const canSubmit =
        hasJobDetails &&
        hasResume &&
        !form.processing &&
        !isQuotaReached &&
        !isCooldownActive;

    useEffect(() => {
        const timer = window.setInterval(() => {
            setTimerState((state) => {
                const currentTime = Date.now();
                const cooldownEndsAt =
                    state.currentTime !== null &&
                    state.cooldownSecondsRemaining === cooldownSecondsRemaining
                        ? state.cooldownEndsAt
                        : currentTime + cooldownSecondsRemaining * 1000;

                return {
                    currentTime,
                    cooldownEndsAt,
                    cooldownSecondsRemaining,
                };
            });
        }, 1000);

        return () => window.clearInterval(timer);
    }, [cooldownSecondsRemaining]);

    useEffect(() => {
        setOpenAnalysisId(currentAnalysisId ?? null);
    }, [currentAnalysisId, analyses.current_page]);

    const selectApplication = (value: string) => {
        setSubmitError(null);
        setIsApplicationDetailsOpen(false);
        setIsApplicationModalOpen(false);
        const application = applications.find(
            (item) => String(item.application_id) === value,
        );

        form.setData({
            ...form.data,
            job_application_id: value,
            custom_job_title:
                application?.job_title || form.data.custom_job_title,
            custom_company_name:
                application?.company?.name || form.data.custom_company_name,
        });
    };

    const selectJobSource = (source: JobSource) => {
        setSubmitError(null);
        const savedApplicationId = applications.some(
            (application) =>
                String(application.application_id) ===
                form.data.job_application_id,
        )
            ? form.data.job_application_id
            : applications[0]
              ? String(applications[0].application_id)
              : '';

        form.setData({
            ...form.data,
            job_source: source,
            job_application_id:
                source === 'application' ? savedApplicationId : '',
        });
    };

    const selectResumeSource = (source: ResumeSource) => {
        setSubmitError(null);
        form.setData({
            ...form.data,
            resume_source: source,
            resume_document_id:
                source === 'document'
                    ? form.data.resume_document_id ||
                      (resumeDocuments[0]
                          ? String(resumeDocuments[0].document_id)
                          : '')
                    : '',
            resume_file: null,
        });
    };

    const selectResumeFile = (file: File | null) => {
        setSubmitError(null);
        form.setData('resume_file', file);
    };

    const dropResumeFile = (event: DragEvent<HTMLLabelElement>) => {
        event.preventDefault();
        selectResumeFile(event.dataTransfer.files?.[0] || null);
    };

    const submit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setSubmitError(null);
        form.clearErrors();

        if (!hasJobDetails) {
            const message =
                form.data.job_source === 'application' && !selectedApplication
                    ? 'Add a job application first or enter the job details manually.'
                    : 'Complete the job title and job description first.';

            console.error('Resume analysis blocked: job details are missing.');
            setSubmitError(message);
            toast.error(message);

            return;
        }

        if (!hasResume) {
            const message = 'Select or upload a resume first.';

            console.error('Resume analysis blocked: resume is missing.');
            setSubmitError(message);
            toast.error(message);

            return;
        }

        const toastId = toast.loading('Analyzing resume...');
        let keepToastVisible = false;

        form.post('/analyze-resume', {
            forceFormData: true,
            preserveScroll: true,
            onSuccess: () => {
                form.reset('resume_file');
                console.info('Resume analysis completed and saved.');
                toast.dismiss(toastId);
            },
            onError: (nextErrors) => {
                const message = firstError(nextErrors as FormErrors);

                keepToastVisible = true;
                setSubmitError(message);
                toast.error(message, { id: toastId });
            },
            onFinish: () => {
                if (!keepToastVisible) {
                    toast.dismiss(toastId);
                }
            },
        });
    };

    const toggleAnalysisCard = (id: number, open: boolean) => {
        setOpenAnalysisId(open ? id : null);
    };

    const openApplicationDetails = () => {
        if (!selectedApplication) {
            console.error('Application details could not be opened.');

            return;
        }

        console.info('Application details opened.', {
            applicationId: selectedApplication.application_id,
        });
        setIsApplicationModalOpen(true);
    };

    const openResumePreview = () => {
        if (!selectedResumeDocument?.file_url) {
            console.error('Resume preview could not be opened.', {
                documentId: selectedResumeDocument?.document_id,
            });

            return;
        }

        console.info('Resume preview opened.', {
            documentId: selectedResumeDocument.document_id,
        });
        setIsResumePreviewOpen(true);
    };

    return (
        <>
            <Head title="Analyze Job & Resume" />
            <div className="flex h-full flex-1 flex-col gap-4 overflow-x-auto bg-[#eef3ef] p-4 dark:bg-background">
                <div className="flex flex-col gap-4 rounded-lg border border-[#cbd8cf] bg-[#f8faf7] p-4 shadow-sm lg:flex-row lg:items-center lg:justify-between dark:border-[#33463a] dark:bg-[#16231c]">
                    <div>
                        <h1 className="text-xl font-semibold tracking-tight">
                            Analyze Job & Resume
                        </h1>
                        <p className="text-sm text-muted-foreground">
                            Match your resume to an application and save the
                            feedback with that job.
                        </p>
                    </div>
                    <div className="grid gap-2 rounded-md border border-[#cbd8cf] bg-white/70 p-2 text-xs shadow-xs sm:grid-cols-3 dark:border-[#33463a] dark:bg-[#213128]/50">
                        <StatusMetric
                            label="Analyses left"
                            value={`${remaining}/${dailyLimit}`}
                        />
                        <StatusMetric
                            label={
                                isCooldownActive
                                    ? 'Ready again in'
                                    : 'Availability'
                            }
                            value={
                                isCooldownActive
                                    ? formatCooldown(cooldownRemaining)
                                    : 'Ready'
                            }
                            detail={
                                isCooldownActive
                                    ? `${cooldownMinutes}-minute interval`
                                    : undefined
                            }
                            emphasized
                        />
                        <StatusMetric
                            label="Daily reset"
                            value={formatCooldown(resetRemaining)}
                            detail={formatTime(nextResetAt)}
                        />
                    </div>
                </div>

                <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,640px)_minmax(360px,1fr)]">
                    <form
                        onSubmit={submit}
                        className="w-full max-w-[640px] space-y-4 rounded-lg border border-[#cbd8cf] bg-[#f8faf7] p-4 shadow-sm dark:border-[#33463a] dark:bg-[#16231c]"
                    >
                        {submitError ? (
                            <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
                                {submitError}
                            </div>
                        ) : null}

                        <div className="space-y-3">
                            <div>
                                <WorkflowStepHeading
                                    step="1"
                                    title="Choose the job to match"
                                    description="Use a saved application, or enter the role manually." />
                                <SegmentedControl
                                    value={form.data.job_source}
                                    options={[
                                        {
                                            value: 'application',
                                            label: 'Use saved application',
                                        },
                                        {
                                            value: 'custom',
                                            label: 'Enter custom job',
                                        },
                                    ]}
                                    onChange={selectJobSource}
                                />
                                <InputError message={errors.job_source} />
                            </div>

                            {form.data.job_source === 'application' ? (
                                <div className="space-y-3">
                                    {applications.length ? (
                                        <div>
                                            <Label htmlFor="application">
                                                Application
                                            </Label>
                                            <Select
                                                value={
                                                    form.data
                                                        .job_application_id
                                                }
                                                onValueChange={
                                                    selectApplication
                                                }
                                            >
                                                <SelectTrigger
                                                    id="application"
                                                    className="mt-2 w-full"
                                                >
                                                    <SelectValue placeholder="Select an application" />
                                                </SelectTrigger>
                                                <SelectContent
                                                    position="item-aligned"
                                                    avoidCollisions
                                                    collisionPadding={16}
                                                >
                                                    {applications.map(
                                                        (application) => (
                                                            <SelectItem
                                                                key={
                                                                    application.application_id
                                                                }
                                                                value={String(
                                                                    application.application_id,
                                                                )}
                                                            >
                                                                {
                                                                    application.job_title
                                                                }{' '}
                                                                -{' '}
                                                                {application
                                                                    .company
                                                                    ?.name ||
                                                                    'Unknown company'}
                                                            </SelectItem>
                                                        ),
                                                    )}
                                                </SelectContent>
                                            </Select>
                                            <InputError
                                                message={
                                                    errors.job_application_id
                                                }
                                            />
                                        </div>
                                    ) : (
                                        <div className="rounded-md border border-dashed border-[#aebfb3] bg-white/45 p-5 dark:border-[#405649] dark:bg-[#213128]/35">
                                            <div className="flex items-start gap-3">
                                                <BriefcaseBusiness className="mt-0.5 size-5 shrink-0 text-[#3f7252] dark:text-[#8fd0a5]" />
                                                <div className="min-w-0">
                                                    <p className="font-medium">
                                                        No saved applications yet
                                                    </p>
                                                    <p className="mt-1 text-sm leading-6 text-muted-foreground">
                                                        Add a job application to track it across JobTrackr, or enter the job details manually for this analysis.
                                                    </p>
                                                    <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                                                        <Button asChild size="sm">
                                                            <Link href="/applications">
                                                                Add job application
                                                                <ArrowRight className="size-4" />
                                                            </Link>
                                                        </Button>
                                                        <Button
                                                            type="button"
                                                            size="sm"
                                                            variant="outline"
                                                            onClick={() =>
                                                                selectJobSource(
                                                                    'custom',
                                                                )
                                                            }
                                                        >
                                                            Enter job details manually
                                                        </Button>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    )}

                                    {selectedApplication ? (
                                        <Collapsible
                                            open={isApplicationDetailsOpen}
                                            onOpenChange={
                                                setIsApplicationDetailsOpen
                                            }
                                            className="rounded-md border border-[#cbd8cf] bg-white/60 p-3 text-sm dark:border-[#33463a] dark:bg-[#213128]/50"
                                        >
                                            <p className="font-medium">
                                                {selectedApplication.job_title}
                                            </p>
                                            <p className="mt-1 text-muted-foreground">
                                                {selectedApplication.company
                                                    ?.name || 'Unknown company'}
                                                {' - '}
                                                {selectedApplication.location ||
                                                    'Location not set'}
                                                {' - '}
                                                {selectedApplication.applied_date
                                                    ? `Applied ${formatDate(selectedApplication.applied_date)}`
                                                    : 'Applied date not set'}
                                            </p>
                                            <div className="mt-4 flex items-end justify-between gap-3">
                                                <div>
                                                    <p className="font-medium">
                                                        {selectedApplicationDescription
                                                            ? 'Job description found'
                                                            : 'Job description missing'}
                                                    </p>
                                                    <p className="text-muted-foreground">
                                                        {selectedApplicationDescription.length.toLocaleString()}{' '}
                                                        characters
                                                    </p>
                                                </div>
                                                <div className="flex shrink-0 flex-wrap justify-end gap-2">
                                                    <CollapsibleTrigger
                                                        asChild
                                                        disabled={
                                                            !selectedApplicationDescription
                                                        }
                                                    >
                                                        <Button
                                                            type="button"
                                                            size="sm"
                                                            variant="outline"
                                                            disabled={
                                                                !selectedApplicationDescription
                                                            }
                                                        >
                                                            {isApplicationDetailsOpen
                                                                ? 'Hide details'
                                                                : 'Show details'}
                                                            <ChevronDown
                                                                className={`size-4 transition-transform ${
                                                                    isApplicationDetailsOpen
                                                                        ? 'rotate-180'
                                                                        : ''
                                                                }`}
                                                            />
                                                        </Button>
                                                    </CollapsibleTrigger>
                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        variant="outline"
                                                        onClick={
                                                            openApplicationDetails
                                                        }
                                                    >
                                                        View details
                                                    </Button>
                                                </div>
                                            </div>
                                            {selectedApplicationDescription ? (
                                                <CollapsibleContent>
                                                    <div className="mt-3 max-h-64 overflow-y-auto rounded-md border border-[#cbd8cf] bg-[#f8faf7] p-3 whitespace-pre-wrap text-muted-foreground dark:border-[#33463a] dark:bg-[#16231c]">
                                                        {
                                                            selectedApplicationDescription
                                                        }
                                                    </div>
                                                </CollapsibleContent>
                                            ) : null}
                                        </Collapsible>
                                    ) : null}
                                </div>
                            ) : (
                                <>
                                    <div>
                                        <Label htmlFor="custom-job-title">
                                            Job title
                                        </Label>
                                        <Input
                                            id="custom-job-title"
                                            className="mt-2"
                                            value={form.data.custom_job_title}
                                            onChange={(event) =>
                                                form.setData(
                                                    'custom_job_title',
                                                    event.target.value,
                                                )
                                            }
                                            placeholder="Software Engineer"
                                        />
                                        <InputError
                                            message={errors.custom_job_title}
                                        />
                                    </div>

                                    <div>
                                        <Label htmlFor="custom-company-name">
                                            Company - optional
                                        </Label>
                                        <Input
                                            id="custom-company-name"
                                            className="mt-2"
                                            value={
                                                form.data.custom_company_name
                                            }
                                            onChange={(event) =>
                                                form.setData(
                                                    'custom_company_name',
                                                    event.target.value,
                                                )
                                            }
                                            placeholder="Thales"
                                        />
                                        <InputError
                                            message={errors.custom_company_name}
                                        />
                                    </div>

                                    <div>
                                        <Label htmlFor="job-post-url">
                                            Job post URL - optional
                                        </Label>
                                        <Input
                                            id="job-post-url"
                                            className="mt-2"
                                            value={form.data.job_post_url}
                                            onChange={(event) =>
                                                form.setData(
                                                    'job_post_url',
                                                    event.target.value,
                                                )
                                            }
                                            placeholder="https://..."
                                        />
                                        <InputError
                                            message={errors.job_post_url}
                                        />
                                    </div>

                                    <div>
                                        <Label htmlFor="job-description">
                                            Job description
                                        </Label>
                                        <textarea
                                            id="job-description"
                                            value={form.data.job_description}
                                            onChange={(event) =>
                                                form.setData(
                                                    'job_description',
                                                    event.target.value,
                                                )
                                            }
                                            rows={8}
                                            className="mt-2 flex w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                                            placeholder="Paste the complete job description here..."
                                        />
                                        <p className="mt-1 text-right text-xs text-muted-foreground">
                                            {form.data.job_description.length.toLocaleString()}{' '}
                                            characters
                                        </p>
                                        <InputError
                                            message={errors.job_description}
                                        />
                                    </div>
                                </>
                            )}
                        </div>

                        <div className="space-y-3">
                            <div>
                                <WorkflowStepHeading
                                    step="2"
                                    title="Choose the resume to review"
                                    description="Select a saved resume or upload a PDF, DOCX, or TXT file."
                                />
                                <SegmentedControl
                                    value={form.data.resume_source}
                                    options={[
                                        {
                                            value: 'document',
                                            label: 'Use saved resume',
                                            disabled: !resumeDocuments.length,
                                        },
                                        {
                                            value: 'upload',
                                            label: 'Upload another',
                                        },
                                    ]}
                                    onChange={selectResumeSource}
                                />
                                <InputError message={errors.resume_source} />
                            </div>

                            {form.data.resume_source === 'document' ? (
                                <div className="space-y-3">
                                    <div>
                                        <Label htmlFor="resume-document">
                                            Resume
                                        </Label>
                                        <Select
                                            value={form.data.resume_document_id}
                                            onValueChange={(value) => {
                                                setIsResumePreviewOpen(false);
                                                form.setData(
                                                    'resume_document_id',
                                                    value,
                                                );
                                            }}
                                        >
                                            <SelectTrigger
                                                id="resume-document"
                                                className="mt-2 w-full"
                                            >
                                                <SelectValue placeholder="Select a saved resume" />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {resumeDocuments.map(
                                                    (resume) => (
                                                        <SelectItem
                                                            key={
                                                                resume.document_id
                                                            }
                                                            value={String(
                                                                resume.document_id,
                                                            )}
                                                        >
                                                            {resume.file_name}
                                                        </SelectItem>
                                                    ),
                                                )}
                                            </SelectContent>
                                        </Select>
                                    </div>

                                    {selectedResumeDocument ? (
                                        <div className="flex items-start gap-3 rounded-md border border-[#cbd8cf] bg-white/60 p-3 text-sm dark:border-[#33463a] dark:bg-[#213128]/50">
                                            <FileText className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
                                            <div className="min-w-0 flex-1">
                                                <p className="truncate font-medium">
                                                    {
                                                        selectedResumeDocument.file_name
                                                    }
                                                </p>
                                                <p className="mt-1 text-muted-foreground">
                                                    Updated{' '}
                                                    {formatDate(
                                                        selectedResumeDocument.created_at,
                                                    )}{' '}
                                                    -{' '}
                                                    {formatFileSize(
                                                        selectedResumeDocument.file_size,
                                                    )}
                                                </p>
                                                <div className="mt-3 flex justify-end gap-2">
                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        variant="outline"
                                                        disabled={
                                                            !selectedResumeDocument.file_url
                                                        }
                                                        onClick={
                                                            openResumePreview
                                                        }
                                                    >
                                                        Preview
                                                    </Button>
                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        variant="outline"
                                                        onClick={() =>
                                                            document
                                                                .getElementById(
                                                                    'resume-document',
                                                                )
                                                                ?.click()
                                                        }
                                                    >
                                                        Change
                                                    </Button>
                                                </div>
                                            </div>
                                        </div>
                                    ) : null}
                                    <InputError
                                        message={errors.resume_document_id}
                                    />
                                </div>
                            ) : null}

                            {form.data.resume_source === 'upload' ? (
                                <div>
                                    <label
                                        htmlFor="resume-file"
                                        onDrop={dropResumeFile}
                                        onDragOver={(event) =>
                                            event.preventDefault()
                                        }
                                        className="flex min-h-40 cursor-pointer flex-col items-center justify-center rounded-md border border-dashed border-[#aebfb3] bg-white/50 p-6 text-center text-sm transition-colors hover:bg-white/80 dark:border-[#33463a] dark:bg-[#213128]/40 dark:hover:bg-[#213128]/70"
                                    >
                                        <Upload className="mb-3 size-6 text-muted-foreground" />
                                        <span className="font-medium">
                                            {form.data.resume_file
                                                ? form.data.resume_file.name
                                                : 'Drop your resume here'}
                                        </span>
                                        <span className="mt-1 text-muted-foreground">
                                            or click to browse your computer
                                        </span>
                                        <span className="mt-4 text-xs text-muted-foreground">
                                            PDF, DOCX, or TXT - Max 5 MB
                                        </span>
                                        <Input
                                            id="resume-file"
                                            type="file"
                                            accept=".pdf,.docx,.txt"
                                            className="sr-only"
                                            onChange={(event) =>
                                                selectResumeFile(
                                                    event.target.files?.[0] ||
                                                        null,
                                                )
                                            }
                                        />
                                    </label>
                                    <InputError message={errors.resume_file} />
                                </div>
                            ) : null}
                        </div>

                        <InputError message={errors.analysis} />

                        <div className="space-y-4 border-t border-[#d8e2db] pt-4 dark:border-[#33463a]">
                            <WorkflowStepHeading
                                step="3"
                                title="Review and analyze"
                                description="When both inputs are ready, JobTrackr will compare them and save the result with the application. "
                            />
                            <div className="grid gap-2 sm:grid-cols-2">
                                <ReadinessItem
                                    ready={hasJobDetails}
                                    label="Job details ready"
                                    missingLabel={
                                        form.data.job_source === 'application'
                                            ? 'Select an application with a job description'
                                            : 'Add the job title and description'
                                    }
                                />
                                <ReadinessItem
                                    ready={hasResume}
                                    label="Resume ready"
                                    missingLabel="Select or upload a resume"
                                />
                            </div>
                            <Button
                                type="submit"
                                className="min-h-11 w-full bg-[#17201b] text-[#f4f8f2] hover:bg-[#2d3b31] dark:bg-[#f3c76a] dark:text-[#17201b] dark:hover:bg-[#e0b657]"
                                disabled={!canSubmit}
                            >
                                {form.processing ? (
                                    <Spinner />
                                ) : (
                                    <Sparkles className="size-4" />
                                )}
                                {submitLabel}
                            </Button>
                        </div>
                    </form>

                    <section className="flex min-w-0 flex-col gap-4 xl:sticky xl:top-4 xl:max-h-[calc(100dvh-14rem)]">
                        <div className="shrink-0 rounded-lg border border-[#cbd8cf] bg-[#f8faf7] p-4 shadow-sm dark:border-[#33463a] dark:bg-[#16231c]">
                            <h2 className="font-semibold">Analysis results</h2>
                            <p className="mt-1 text-sm text-muted-foreground">
                                Open a result to review the match overview,
                                tailoring priorities, and suggested resume
                                improvements in order.
                            </p>
                        </div>
                        <div
                            className="min-h-0 space-y-4 xl:overflow-y-auto xl:pr-1"
                            role="region"
                            aria-label="Analysis results"
                            tabIndex={0}
                        >
                            {analyses.data.map((item) => (
                                <AnalysisCard
                                    key={item.resume_analysis_id}
                                    item={item}
                                    isOpen={
                                        openAnalysisId === item.resume_analysis_id
                                    }
                                    onOpenChange={(open) =>
                                        toggleAnalysisCard(
                                            item.resume_analysis_id,
                                            open,
                                        )
                                    }
                                />
                            ))}
                            {!analyses.data.length && (
                                <div className="rounded-lg border border-dashed border-[#aebfb3] bg-[#f8faf7]/60 p-8 text-center dark:border-[#405649] dark:bg-[#16231c]/60">
                                    <FileSearch className="mx-auto size-7 text-[#3f7252] dark:text-[#8fd0a5]" />
                                    <h3 className="mt-4 font-semibold">
                                        No resume analyses yet
                                    </h3>
                                    <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted-foreground">
                                        Complete the three steps to see your match
                                        score, missing skills, useful keywords, and
                                        prioritized resume improvements here.
                                    </p>
                                </div>
                            )}
                        </div>
                        {analyses.links.length > 3 ? (
                            <nav
                                aria-label="Analysis results pages"
                                className="flex shrink-0 flex-col gap-2 rounded-lg border border-[#cbd8cf] bg-[#f8faf7] p-3 text-sm shadow-sm dark:border-[#33463a] dark:bg-[#16231c]"
                            >
                                <p className="text-muted-foreground">
                                    Showing {analyses.from ?? 0} to{' '}
                                    {analyses.to ?? 0} of {analyses.total}
                                </p>
                                <div className="flex flex-wrap gap-1">
                                    {analyses.links.map((link, index) =>
                                        link.url ? (
                                            <Button
                                                key={`${link.label}-${index}`}
                                                asChild
                                                variant={
                                                    link.active
                                                        ? 'secondary'
                                                        : 'outline'
                                                }
                                                size="sm"
                                            >
                                                <Link
                                                    href={link.url}
                                                    only={['analyses']}
                                                    preserveState
                                                    preserveScroll
                                                    aria-current={
                                                        link.active
                                                            ? 'page'
                                                            : undefined
                                                    }
                                                    onSuccess={() =>
                                                        console.info(
                                                            'Resume analysis page loaded.',
                                                            { url: link.url },
                                                        )
                                                    }
                                                    onError={() =>
                                                        console.error(
                                                            'Resume analysis page could not be loaded.',
                                                            { url: link.url },
                                                        )
                                                    }
                                                >
                                                    {cleanPageLabel(link.label)}
                                                </Link>
                                            </Button>
                                        ) : (
                                            <Button
                                                key={`${link.label}-${index}`}
                                                type="button"
                                                variant="outline"
                                                size="sm"
                                                disabled
                                            >
                                                {cleanPageLabel(link.label)}
                                            </Button>
                                        ),
                                    )}
                                </div>
                            </nav>
                        ) : null}
                    </section>
                </div>
            </div>

            <Dialog
                open={isApplicationModalOpen}
                onOpenChange={setIsApplicationModalOpen}
            >
                <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
                    <DialogHeader>
                        <DialogTitle>
                            {selectedApplication?.job_title ||
                                'Application details'}
                        </DialogTitle>
                        <DialogDescription>
                            {selectedApplication?.company?.name ||
                                'Unknown company'}
                        </DialogDescription>
                    </DialogHeader>

                    {selectedApplication ? (
                        <div className="space-y-5 text-sm">
                            <dl className="grid gap-4 rounded-md border border-[#cbd8cf] bg-[#f8faf7] p-4 sm:grid-cols-2 dark:border-[#33463a] dark:bg-[#16231c]">
                                <ApplicationDetail
                                    label="Status"
                                    value={formatStatus(
                                        selectedApplication.status,
                                    )}
                                />
                                <ApplicationDetail
                                    label="Applied date"
                                    value={
                                        selectedApplication.applied_date
                                            ? formatDate(
                                                  selectedApplication.applied_date,
                                              )
                                            : 'Not set'
                                    }
                                />
                                <ApplicationDetail
                                    label="Location"
                                    value={
                                        selectedApplication.location ||
                                        'Not specified'
                                    }
                                />
                                <ApplicationDetail
                                    label="Work setup"
                                    value={
                                        selectedApplication.work_setup ||
                                        'Not specified'
                                    }
                                />
                                <ApplicationDetail
                                    label="Job type"
                                    value={
                                        selectedApplication.job_type ||
                                        'Not specified'
                                    }
                                />
                                <ApplicationDetail
                                    label="Salary"
                                    value={formatSalary(
                                        selectedApplication.salary_min,
                                        selectedApplication.salary_max,
                                    )}
                                />
                            </dl>

                            {selectedApplication.job_post_url ? (
                                <div>
                                    <p className="font-medium">Job post</p>
                                    <a
                                        href={selectedApplication.job_post_url}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="mt-1 block break-all text-primary underline underline-offset-4"
                                    >
                                        {selectedApplication.job_post_url}
                                    </a>
                                </div>
                            ) : null}

                            <div>
                                <p className="font-medium">Job description</p>
                                <div className="mt-2 max-h-80 overflow-y-auto rounded-md border border-[#cbd8cf] bg-[#f8faf7] p-4 whitespace-pre-wrap text-muted-foreground dark:border-[#33463a] dark:bg-[#16231c]">
                                    {selectedApplicationDescription ||
                                        'No job description has been saved for this application.'}
                                </div>
                            </div>
                        </div>
                    ) : null}
                </DialogContent>
            </Dialog>

            <Dialog
                open={isResumePreviewOpen}
                onOpenChange={setIsResumePreviewOpen}
            >
                <DialogContent className="h-[90vh] max-h-[90vh] grid-rows-[auto_minmax(0,1fr)] p-4 sm:max-w-4xl sm:p-6">
                    <DialogHeader className="pr-8">
                        <DialogTitle>Resume preview</DialogTitle>
                        <DialogDescription className="truncate">
                            {selectedResumeDocument?.file_name}
                        </DialogDescription>
                    </DialogHeader>

                    {selectedResumeDocument?.file_url ? (
                        <iframe
                            src={selectedResumeDocument.file_url}
                            title={`Preview of ${selectedResumeDocument.file_name}`}
                            className="h-full min-h-0 w-full rounded-md border border-[#cbd8cf] bg-white dark:border-[#33463a]"
                            onLoad={() =>
                                console.info('Resume preview loaded.', {
                                    documentId:
                                        selectedResumeDocument.document_id,
                                })
                            }
                            onError={() =>
                                console.error(
                                    'Resume preview failed to load.',
                                    {
                                        documentId:
                                            selectedResumeDocument.document_id,
                                    },
                                )
                            }
                        />
                    ) : (
                        <div className="flex items-center justify-center rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
                            A preview is not available for this resume.
                        </div>
                    )}
                </DialogContent>
            </Dialog>
        </>
    );
}

function ApplicationDetail({ label, value }: { label: string; value: string }) {
    return (
        <div>
            <dt className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                {label}
            </dt>
            <dd className="mt-1 font-medium">{value}</dd>
        </div>
    );
}

function WorkflowStepHeading({
    step,
    title,
    description,
}: {
    step: string;
    title: string;
    description: string;
}) {
    return (
        <div className="flex items-start gap-3">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[#17201b] text-xs font-semibold text-[#f4f8f2] dark:bg-[#f3c76a] dark:text-[#17201b]">
                {step}
            </span>
            <div>
                <h2 className="text-sm font-semibold">{title}</h2>
                <p className="mt-1 max-w-xl text-sm leading-6 text-muted-foreground">
                    {description}
                </p>
            </div>
        </div>
    );
}

function ReadinessItem({
    ready,
    label,
    missingLabel,
}: {
    ready: boolean;
    label: string;
    missingLabel: string;
}) {
    return (
        <div className="flex min-h-10 items-center gap-2 rounded-md bg-white/55 px-3 py-2 text-sm dark:bg-[#213128]/45">
            {ready ? (
                <CheckCircle2 className="size-4 shrink-0 text-[#3f7252] dark:text-[#8fd0a5]" />
            ) : (
                <CircleAlert className="size-4 shrink-0 text-amber-700 dark:text-amber-300" />
            )}
            <span className={ready ? 'font-medium' : 'text-muted-foreground'}>
                {ready ? label : missingLabel}
            </span>
        </div>
    );
}

function StatusMetric({
    label,
    value,
    detail,
    emphasized = false,
}: {
    label: string;
    value: string;
    detail?: string;
    emphasized?: boolean;
}) {
    const helperClassName = emphasized
        ? 'text-[#dbe7df] dark:text-[#5c4a16]'
        : 'text-muted-foreground';

    return (
        <div
            className={`rounded-sm px-3 py-2 ${
                emphasized
                    ? 'bg-[#17201b] text-[#f4f8f2] dark:bg-[#f3c76a] dark:text-[#17201b]'
                    : 'bg-[#f8faf7] text-foreground dark:bg-[#16231c]'
            }`}
        >
            <p
                className={`text-[11px] font-medium tracking-wide uppercase ${helperClassName}`}
            >
                {label}
            </p>
            <p className="mt-0.5 text-base leading-none font-semibold">
                {value}
            </p>
            {detail ? (
                <p className={`mt-1 text-[11px] ${helperClassName}`}>
                    {detail}
                </p>
            ) : null}
        </div>
    );
}

function SegmentedControl<T extends string>({
    value,
    options,
    onChange,
}: {
    value: T;
    options: Array<{ value: T; label: string; disabled?: boolean }>;
    onChange: (value: T) => void;
}) {
    return (
        <div
            className="mt-2 inline-flex w-full rounded-md border border-[#cbd8cf] bg-white/60 p-1 sm:w-auto dark:border-[#33463a] dark:bg-[#213128]/50"
            role="group"
        >
            {options.map((option) => {
                const isSelected = value === option.value;

                return (
                    <button
                        key={option.value}
                        type="button"
                        disabled={option.disabled}
                        aria-pressed={isSelected}
                        onClick={() => onChange(option.value)}
                        className={`min-h-8 flex-1 rounded-sm px-3 py-1.5 text-sm font-medium transition-colors sm:flex-none ${
                            isSelected
                                ? 'bg-[#17201b] text-[#f4f8f2] shadow-xs dark:bg-[#f3c76a] dark:text-[#17201b]'
                                : 'text-muted-foreground hover:bg-[#e6f2ea] hover:text-foreground dark:hover:bg-[#203529]'
                        } ${
                            option.disabled
                                ? 'cursor-not-allowed opacity-50'
                                : ''
                        }`}
                    >
                        {option.label}
                    </button>
                );
            })}
        </div>
    );
}

function AnalysisCard({
    item,
    isOpen,
    onOpenChange,
}: {
    item: ResumeAnalysis;
    isOpen: boolean;
    onOpenChange: (open: boolean) => void;
}) {
    const title = analysisTitle(item);
    const company = analysisCompanyName(item);
    const titleIsCompany = title.toLowerCase() === company.toLowerCase();
    const matchLabel =
        item.match_score >= 80
            ? 'Strong match'
            : item.match_score >= 60
              ? 'Good foundation'
              : 'Needs tailoring';
    const matchDescription =
        item.match_score >= 80
            ? 'Focus on the remaining gaps before applying.'
            : item.match_score >= 60
              ? 'Prioritize the recommended keywords and evidence.'
              : 'Work through the improvements before submitting.';

    return (
        <Collapsible
            open={isOpen}
            onOpenChange={onOpenChange}
            className="overflow-hidden rounded-lg border border-[#cbd8cf] bg-[#f8faf7] shadow-sm dark:border-[#33463a] dark:bg-[#16231c]"
        >
            <CollapsibleTrigger className="flex w-full flex-col gap-4 p-4 text-left sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1">
                    <div className="flex items-start gap-3">
                        <SearchCheck className="mt-0.5 size-5 shrink-0 text-[#3f7252] dark:text-[#8fd0a5]" />
                        <div className="min-w-0">
                            <h2 className="font-semibold">{title}</h2>
                            <p className="mt-1 text-sm text-muted-foreground">
                                {titleIsCompany ? '' : `${company} - `}
                                Analyzed on {formatDate(item.created_at)}
                            </p>
                            {item.resume_document ? (
                                <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
                                    <FileText className="size-3.5" />
                                    <span className="truncate">
                                        {item.resume_document.file_name}
                                    </span>
                                </p>
                            ) : null}
                        </div>
                    </div>
                </div>
                <div className="flex w-full items-center justify-between gap-3 sm:w-auto sm:justify-end">
                    <div className="text-left sm:text-right">
                        <p className="text-lg leading-none font-semibold tabular-nums">
                            {item.match_score}%
                        </p>
                        <p className="mt-1 text-xs font-medium text-muted-foreground">
                            {matchLabel}
                        </p>
                    </div>
                    <ChevronDown
                        className={`size-5 text-muted-foreground transition-transform ${
                            isOpen ? 'rotate-180' : ''
                        }`}
                    />
                </div>
            </CollapsibleTrigger>
            <CollapsibleContent>
                <div className="border-t border-[#d8e2db] px-4 pb-5 dark:border-[#33463a]">
                    <div className="flex items-start gap-3 py-4">
                        <Target className="mt-0.5 size-5 shrink-0 text-[#3f7252] dark:text-[#8fd0a5]" />
                        <div>
                            <p className="text-sm font-semibold">
                                {matchLabel}
                            </p>
                            <p className="mt-1 text-sm leading-6 text-muted-foreground">
                                {matchDescription}
                            </p>
                        </div>
                    </div>

                    {resultGroups.map((group) => (
                        <section
                            key={group.title}
                            className="border-t border-[#d8e2db] py-5 dark:border-[#33463a]"
                        >
                            <div>
                                <h3 className="text-sm font-semibold">
                                    {group.title}
                                </h3>
                                <p className="mt-1 text-sm text-muted-foreground">
                                    {group.description}
                                </p>
                            </div>
                            <div className="mt-4 grid md:grid-cols-2 md:divide-x md:divide-[#d8e2db] dark:md:divide-[#33463a]">
                                {group.sections.map((section, index) => (
                                    <AnalysisResultSection
                                        key={section.key}
                                        title={section.title}
                                        entries={item.analysis[section.key]}
                                        tone={section.tone}
                                        className={
                                            index === 0
                                                ? 'pb-4 md:pr-4 md:pb-0'
                                                : 'border-t border-[#d8e2db] pt-4 md:border-t-0 md:pt-0 md:pl-4 dark:border-[#33463a]'
                                        }
                                    />
                                ))}
                            </div>
                        </section>
                    ))}
                </div>
            </CollapsibleContent>
        </Collapsible>
    );
}

function AnalysisResultSection({
    title,
    entries,
    tone,
    className,
}: {
    title: string;
    entries: string[];
    tone: 'positive' | 'attention' | 'action';
    className?: string;
}) {
    const Icon =
        tone === 'positive'
            ? CheckCircle2
            : tone === 'attention'
              ? CircleAlert
              : WandSparkles;
    const iconClassName =
        tone === 'positive'
            ? 'text-[#3f7252] dark:text-[#8fd0a5]'
            : tone === 'attention'
              ? 'text-amber-700 dark:text-amber-300'
              : 'text-[#315f75] dark:text-[#8bc7df]';

    return (
        <div className={className}>
            <div className="flex items-center gap-2">
                <Icon className={`size-4 shrink-0 ${iconClassName}`} />
                <h4 className="text-sm font-medium">{title}</h4>
            </div>
            <ul className="mt-3 space-y-2.5 text-sm leading-6 text-muted-foreground">
                {entries.length ? (
                    entries.map((entry) => (
                        <li key={entry} className="flex items-start gap-2">
                            <Check className="mt-1.5 size-3 shrink-0 opacity-65" />
                            <span>{entry}</span>
                        </li>
                    ))
                ) : (
                    <li className="flex items-start gap-2">
                        <Check className="mt-1.5 size-3 shrink-0 opacity-65" />
                        <span>No issues identified in this area.</span>
                    </li>
                )}
            </ul>
        </div>
    );
}

AnalyzeResume.layout = {
    breadcrumbs: [{ title: 'Analyze Job & Resume', href: '/analyze-resume' }],
};
