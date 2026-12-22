targetScope = 'resourceGroup'

@description('Expiry recorded on the disposable staging resources. This tag does not delete resources.')
param expiresAtUtc string

@description('One approved public IPv4 address, without a CIDR suffix, for staging app and Blob access.')
@minLength(7)
@maxLength(15)
param testerIpv4 string

@description('Microsoft Entra user object ID of the operator who copies and verifies staging blobs.')
param operatorObjectId string

@description('Email address approved to receive synthetic staging alerts.')
@secure()
param incidentEmail string

@secure()
@minLength(20)
param postgresAdminPassword string

@secure()
@minLength(20)
param postgresAppPassword string

@secure()
@minLength(32)
param jwtSecret string

var location = 'centralus'
var suffix = uniqueString(resourceGroup().id)
var prefix = 'lifeos-recovery-${suffix}'
var databaseName = 'lifeos_staging'
var appDatabaseUser = 'lifeos_app'
var sourceContainer = 'lifeos-documents'
var restoredContainer = 'lifeos-documents-restored'
var tags = {
  workload: 'LifeOS'
  environment: 'recovery-staging'
  expiresAtUtc: expiresAtUtc
}
var testerIngress = [
  {
    name: 'Approved staging tester'
    ipAddress: '${testerIpv4}/32'
    action: 'Allow'
    priority: 100
  }
]

resource vnet 'Microsoft.Network/virtualNetworks@2024-05-01' = {
  name: '${prefix}-vnet'
  location: location
  tags: tags
  properties: {
    addressSpace: {
      addressPrefixes: ['10.91.0.0/24']
    }
  }
}

resource appSubnet 'Microsoft.Network/virtualNetworks/subnets@2024-05-01' = {
  parent: vnet
  name: 'app'
  properties: {
    addressPrefix: '10.91.0.0/26'
    delegations: [
      {
        name: 'app-service'
        properties: { serviceName: 'Microsoft.Web/serverFarms' }
      }
    ]
    serviceEndpoints: [
      { service: 'Microsoft.Storage' }
    ]
  }
}

resource databaseSubnet 'Microsoft.Network/virtualNetworks/subnets@2024-05-01' = {
  parent: vnet
  name: 'database'
  dependsOn: [appSubnet]
  properties: {
    addressPrefix: '10.91.0.64/26'
    delegations: [
      {
        name: 'postgres-flexible'
        properties: { serviceName: 'Microsoft.DBforPostgreSQL/flexibleServers' }
      }
    ]
  }
}

resource postgresDns 'Microsoft.Network/privateDnsZones@2020-06-01' = {
  name: '${prefix}.postgres.database.azure.com'
  location: 'global'
  tags: tags
}

resource postgresDnsLink 'Microsoft.Network/privateDnsZones/virtualNetworkLinks@2020-06-01' = {
  parent: postgresDns
  name: 'stage-vnet'
  location: 'global'
  properties: {
    registrationEnabled: false
    virtualNetwork: { id: vnet.id }
  }
}

resource postgres 'Microsoft.DBforPostgreSQL/flexibleServers@2024-08-01' = {
  name: '${prefix}-pg'
  location: location
  tags: tags
  sku: {
    name: 'Standard_B1ms'
    tier: 'Burstable'
  }
  dependsOn: [postgresDnsLink]
  properties: {
    version: '17'
    administratorLogin: 'recoveryadmin'
    administratorLoginPassword: postgresAdminPassword
    network: {
      publicNetworkAccess: 'Disabled'
      delegatedSubnetResourceId: databaseSubnet.id
      privateDnsZoneArmResourceId: postgresDns.id
    }
    storage: {
      storageSizeGB: 32
      autoGrow: 'Disabled'
    }
    backup: {
      backupRetentionDays: 7
      geoRedundantBackup: 'Disabled'
    }
  }
}

resource database 'Microsoft.DBforPostgreSQL/flexibleServers/databases@2024-08-01' = {
  parent: postgres
  name: databaseName
  properties: {}
}

resource tls 'Microsoft.DBforPostgreSQL/flexibleServers/configurations@2024-08-01' = {
  parent: postgres
  name: 'require_secure_transport'
  properties: {
    value: 'on'
    source: 'user-override'
  }
}

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: 'lifeosrec${suffix}'
  location: location
  tags: tags
  kind: 'StorageV2'
  sku: { name: 'Standard_LRS' }
  properties: {
    accessTier: 'Hot'
    allowBlobPublicAccess: false
    // Both rehearsal builds use the isolated account's key to sign short-lived file links.
    allowSharedKeyAccess: true
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
    publicNetworkAccess: 'Enabled'
    networkAcls: {
      bypass: 'None'
      defaultAction: 'Deny'
      ipRules: [
        { value: testerIpv4, action: 'Allow' }
      ]
      virtualNetworkRules: [
        { id: appSubnet.id, action: 'Allow' }
      ]
    }
  }
}

resource blobService 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
  properties: {
    isVersioningEnabled: true
    deleteRetentionPolicy: { enabled: true, days: 7 }
    containerDeleteRetentionPolicy: { enabled: true, days: 7 }
  }
}

resource containers 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = [for name in [sourceContainer, restoredContainer]: {
  parent: blobService
  name: name
  properties: { publicAccess: 'None' }
}]

resource blobOperator 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(storage.id, operatorObjectId, 'Storage Blob Data Contributor')
  scope: storage
  properties: {
    principalId: operatorObjectId
    principalType: 'User'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', 'ba92f5b4-2d11-453d-a403-e96b0029c9fe')
  }
}

resource appPlan 'Microsoft.Web/serverfarms@2024-04-01' = {
  name: '${prefix}-plan'
  location: location
  tags: tags
  kind: 'linux'
  sku: { name: 'B1', tier: 'Basic', capacity: 1 }
  properties: { reserved: true }
}

var applications = [
  { role: 'backend', start: 'npm install --omit=dev && npm start', healthPath: '/ready' }
  { role: 'frontend', start: 'node server.js', healthPath: '/login' }
]

resource apps 'Microsoft.Web/sites@2024-04-01' = [for app in applications: {
  name: '${prefix}-${app.role}'
  location: location
  tags: tags
  kind: 'app,linux'
  properties: {
    serverFarmId: appPlan.id
    httpsOnly: true
    publicNetworkAccess: 'Enabled'
    virtualNetworkSubnetId: app.role == 'backend' ? appSubnet.id : null
    siteConfig: {
      linuxFxVersion: 'NODE|24-lts'
      appCommandLine: app.start
      alwaysOn: true
      healthCheckPath: app.healthPath
      http20Enabled: true
      minTlsVersion: '1.2'
      scmMinTlsVersion: '1.2'
      ftpsState: 'Disabled'
      ipSecurityRestrictions: testerIngress
      ipSecurityRestrictionsDefaultAction: 'Deny'
      scmIpSecurityRestrictionsUseMain: true
    }
  }
}]

resource disableScmPasswords 'Microsoft.Web/sites/basicPublishingCredentialsPolicies@2024-04-01' = [for (app, index) in applications: {
  parent: apps[index]
  name: 'scm'
  properties: { allow: false }
}]

resource disableFtpPasswords 'Microsoft.Web/sites/basicPublishingCredentialsPolicies@2024-04-01' = [for (app, index) in applications: {
  parent: apps[index]
  name: 'ftp'
  properties: { allow: false }
}]

resource backendSettings 'Microsoft.Web/sites/config@2024-04-01' = {
  parent: apps[0]
  name: 'appsettings'
  properties: {
    NODE_ENV: 'production'
    DATABASE_URL: 'postgresql://${appDatabaseUser}:${uriComponent(postgresAppPassword)}@${postgres.properties.fullyQualifiedDomainName}/${database.name}?sslmode=verify-full'
    JWT_SECRET: jwtSecret
    AZURE_STORAGE_CONNECTION_STRING: 'DefaultEndpointsProtocol=https;AccountName=${storage.name};AccountKey=${storage.listKeys().keys[0].value};EndpointSuffix=${environment().suffixes.storage}'
    AZURE_STORAGE_CONTAINER: sourceContainer
    GMAIL_INTEGRATION_ENABLED: 'false'
  }
}

resource actionGroup 'Microsoft.Insights/actionGroups@2023-01-01' = {
  name: '${prefix}-alerts'
  location: 'global'
  tags: tags
  properties: {
    enabled: true
    groupShortName: 'LOS-recovery'
    emailReceivers: [
      { name: 'Staging incident owner', emailAddress: incidentEmail, useCommonAlertSchema: true }
    ]
  }
}

resource httpErrors 'Microsoft.Insights/metricAlerts@2018-03-01' = {
  name: '${prefix}-backend-http5xx'
  location: 'global'
  tags: tags
  properties: {
    description: 'LifeOS recovery staging backend returned an HTTP 5xx.'
    severity: 2
    enabled: true
    autoMitigate: true
    scopes: [apps[0].id]
    evaluationFrequency: 'PT1M'
    windowSize: 'PT5M'
    criteria: {
      'odata.type': 'Microsoft.Azure.Monitor.SingleResourceMultipleMetricCriteria'
      allOf: [
        {
          name: 'Staging HTTP 5xx'
          metricNamespace: 'Microsoft.Web/sites'
          metricName: 'Http5xx'
          criterionType: 'StaticThresholdCriterion'
          operator: 'GreaterThan'
          threshold: 0
          timeAggregation: 'Total'
        }
      ]
    }
    actions: [{ actionGroupId: actionGroup.id }]
  }
}

output backendHost string = apps[0].properties.defaultHostName
output frontendHost string = apps[1].properties.defaultHostName
output postgresHost string = postgres.properties.fullyQualifiedDomainName
output storageAccount string = storage.name
output sourceBlobContainer string = sourceContainer
output restoredBlobContainer string = restoredContainer
output postgresSubnetId string = databaseSubnet.id
output postgresPrivateDnsZoneId string = postgresDns.id
