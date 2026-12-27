import { useState, type ReactNode } from "react";
import { Cloud } from "lucide-react";
import { CopyButton } from "../../ui";

const TEMPLATE_URL = "https://github.com/tilianb/hidemyemail/blob/main/infra/aws/hidemyemail.yaml";
const GUIDE_URL = "https://tilianb.github.io/hidemyemail/aws-ses-setup/";

function Command({ children }: { children: string }) {
  return (
    <div className="aws-command">
      <pre tabIndex={0}>{children}</pre>
      <CopyButton text={children} label="Copy" />
    </div>
  );
}

function Step({ title, children }: { title: string; children: ReactNode }) {
  return <li><h3>{title}</h3>{children}</li>;
}

interface Props {
  domain: string;
  region: string;
  workerOrigin: string;
}

/** Commands for infra/aws/hidemyemail.yaml, filled in for this instance. */
export function AwsSetup({ domain, region, workerOrigin }: Props) {
  const [open, setOpen] = useState(false);
  const name = domain || "example.com";
  const deploy = `aws cloudformation deploy --stack-name hidemyemail --region ${region} \\
  --template-file infra/aws/hidemyemail.yaml --capabilities CAPABILITY_IAM \\
  --parameter-overrides Domain=${name}`;
  const outputs = (query: string, format: string) =>
    `aws cloudformation describe-stacks --stack-name hidemyemail --region ${region} \\
  --query "${query}" --output ${format}`;

  return (
    <div className={`card admin-panel-card admin-aws-card stagger-7 ${open ? "is-open" : ""}`}>
      <div className="card-header admin-section-header admin-collapsible-header" onClick={() => setOpen(!open)}>
        <div>
          <span className="card-title admin-section-title"><Cloud size={18} /> AWS Setup</span>
          <p className="admin-section-subtitle">Create the SES, S3 and SNS resources with one template.</p>
        </div>
        <button className="admin-panel-toggle" type="button" aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>
          {open ? "Hide" : "Show"}
        </button>
      </div>
      {open && (
        <div className="card-body aws-setup">
          <p>
            For a new installation. If mail already works here, you don't need this. Run the commands in a copy of the
            repository, with the AWS CLI signed in. They use{" "}
            <a href={TEMPLATE_URL} target="_blank" rel="noopener noreferrer">this CloudFormation template</a>.
          </p>
          <ol>
            <Step title="Create the AWS resources">
              {!domain && <p>Replace example.com with your own domain.</p>}
              <Command>{deploy}</Command>
            </Step>
            <Step title="Copy the results into this server">
              <p>
                This lists the region, bucket, topic ARNs and DNS records. Enter the first four under System Settings on this page, or
                as environment variables. Add the DNS records where your domain is hosted.
              </p>
              <Command>{outputs("Stacks[0].Outputs[].[OutputKey,OutputValue]", "table")}</Command>
            </Step>
            <Step title="Create an access key">
              <p>Prints the access key ID and secret once. Enter both in the same place as the other values.</p>
              <Command>{`aws iam create-access-key --user-name "$(${outputs("Stacks[0].Outputs[?OutputKey=='WorkerUserName'].OutputValue", "text")})"`}</Command>
            </Step>
            <Step title="Connect AWS to this server">
              <p>Do this after the values are saved, because this server has to confirm the connection.</p>
              <Command>{`${deploy} \\\n    WorkerUrl=${workerOrigin}`}</Command>
            </Step>
            <Step title="Turn on receiving">
              <p>
                Only one receipt rule set can be active in a region. If SES already receives other mail here,{" "}
                <a href={GUIDE_URL} target="_blank" rel="noopener noreferrer">read the guide</a> first: this replaces it.
              </p>
              <Command>{`aws ses set-active-receipt-rule-set --rule-set-name hidemyemail-inbound --region ${region}`}</Command>
            </Step>
          </ol>
          <p>Then run Setup doctor again at the top of this page.</p>
        </div>
      )}
    </div>
  );
}
